// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {TestBase} from "./Vm.sol";
import {NetlistProcessor} from "./NetlistProcessor.sol";
import {GuardVault} from "../src/GuardVault.sol";
import {DemoToken} from "../src/DemoToken.sol";

contract GuardVaultTest is TestBase {
    NetlistProcessor proc;
    GuardVault vault;
    DemoToken usdt; // base token, id 1 (never allowed as a buy here)
    DemoToken okb;  // id 2, allowed
    DemoToken scam; // id 3, registered but NOT allowed
    DemoToken unknown; // never registered (id 0)

    address user = address(0xA11CE);
    address agent = address(0xA9E47);
    address solver = address(0x501);
    address treasury = address(0x7EA);

    uint256 constant ID = 77;
    uint256 constant UNIT = 10e6;      // 1 spend unit = 10 dUSDT
    uint8 constant CAP = 50;           // 500 dUSDT per day
    uint16 constant MASK = 1 << 2;     // only dOKB

    function setUp() public {
        proc = new NetlistProcessor();
        bytes memory nl = vm.parseBytes(vm.trim(vm.readFile("../circuit/out/guard.netlist.hex")));
        proc.set(ID, nl, 52, 4);
        vault = new GuardVault(address(proc), ID, treasury, 0.001 ether);
        usdt = new DemoToken("Demo USDT", "dUSDT", 6);
        okb = new DemoToken("Demo OKB", "dOKB", 18);
        scam = new DemoToken("Demo SCAM", "dSCAM", 18);
        unknown = new DemoToken("Demo UNKNOWN", "dUNK", 18);
        vault.registerToken(address(usdt), 1);
        vault.registerToken(address(okb), 2);
        vault.registerToken(address(scam), 3);

        vm.deal(user, 1 ether);
        usdt.mint(user, 1000e6);
        vm.startPrank(user);
        vault.setGuard{value: 0.001 ether}(address(usdt), MASK, CAP, UNIT, agent);
        usdt.approve(address(vault), type(uint256).max);
        vault.deposit(address(usdt), 1000e6);
        vm.stopPrank();

        okb.mint(solver, 1000e18);
        scam.mint(solver, 1000e18);
        unknown.mint(solver, 1000e18);
        vm.startPrank(solver);
        okb.approve(address(vault), type(uint256).max);
        scam.approve(address(vault), type(uint256).max);
        unknown.approve(address(vault), type(uint256).max);
        vm.stopPrank();
    }

    function _post(uint256 amountIn, address tokenOut, uint256 minOut) internal returns (uint256 id) {
        vm.prank(agent);
        id = vault.postIntent(user, amountIn, tokenOut, minOut, uint64(block.timestamp + 1 hours));
    }

    function _fill(uint256 id, uint256 amountOut) internal returns (bool ok) {
        vm.prank(solver);
        ok = vault.fill(id, amountOut);
    }

    function test_setupFeeGoesToTreasury() public view {
        assertEq(treasury.balance, 0.001 ether, "setup fee");
    }

    function test_honestFillSettles() public {
        uint256 id = _post(100e6, address(okb), 2e18);
        assertTrue(_fill(id, 2.05e18), "honest fill should settle");
        assertEq(vault.balances(user, address(okb)), 2.05e18, "user gets full amountOut");
        assertEq(vault.balances(user, address(usdt)), 900e6, "user base debited");
        assertEq(usdt.balanceOf(solver), 100e6, "solver gets amountIn");
        assertEq(okb.balanceOf(treasury), 2.05e18 * 2 / 10_000, "fee paid by solver");
        assertEq(vault.spentToday(user), 10, "spent units");
    }

    function test_exactMinimumPasses() public {
        uint256 id = _post(100e6, address(okb), 2e18);
        assertTrue(_fill(id, 2e18), "exact minimum passes");
    }

    function test_shadySolverBlocked() public {
        uint256 id = _post(100e6, address(okb), 2e18);
        assertTrue(!_fill(id, 1.96e18), "2% under should block");
        (,,,,,, bool done) = vault.intents(id);
        assertTrue(!done, "blocked intent stays open");
        assertEq(vault.balances(user, address(usdt)), 1000e6, "nothing moved");
        (bool allow, uint8 reasons,) = vault.preview(id, 1.96e18);
        assertTrue(!allow, "preview blocks");
        assertEq(reasons, 1, "reason = output");
    }

    function test_oneWeiUnderMinimumBlocked() public {
        uint256 id = _post(100e6, address(okb), 2e18);
        (bool allow, uint8 reasons,) = vault.preview(id, 2e18 - 1);
        assertTrue(!allow, "1 wei under blocks");
        assertEq(reasons, 1, "reason = output");
    }

    function test_scamTokenBlocked() public {
        uint256 id = _post(100e6, address(scam), 2e18);
        assertTrue(!_fill(id, 5e18), "scam token blocked");
        (, uint8 reasons,) = vault.preview(id, 5e18);
        assertEq(reasons, 4, "reason = token");
    }

    function test_unknownTokenBlocked() public {
        uint256 id = _post(100e6, address(unknown), 2e18);
        (, uint8 reasons,) = vault.preview(id, 5e18);
        assertEq(reasons, 4, "unknown token (id 0) blocked");
    }

    function test_overCapSingleTradeBlocked() public {
        uint256 id = _post(501e6, address(okb), 2e18); // 51 units > 50
        (, uint8 reasons,) = vault.preview(id, 3e18);
        assertEq(reasons, 2, "reason = cap");
    }

    function test_capAccumulatesAcrossTrades() public {
        for (uint256 i = 0; i < 5; i++) {
            uint256 id = _post(100e6, address(okb), 1e18);
            assertTrue(_fill(id, 1e18), "under cap");
        }
        uint256 last = _post(1e6, address(okb), 1); // 1 more unit: 51 > 50
        assertTrue(!_fill(last, 1), "rogue agent can't split trades past the cap");
        vm.warp(block.timestamp + 1 days);
        assertTrue(_fill(_post(1e6, address(okb), 1), 1), "cap resets the next day");
    }

    function test_hugeTradeClampsAndFails() public {
        uint256 id = _post(type(uint128).max, address(okb), 1);
        (, uint8 reasons,) = vault.preview(id, type(uint128).max);
        assertEq(reasons, 2, "clamped spend fails cap");
    }

    function test_expiredBlocked() public {
        vm.prank(agent);
        uint256 id = vault.postIntent(user, 100e6, address(okb), 2e18, uint64(block.timestamp + 60));
        vm.warp(block.timestamp + 61);
        assertTrue(!_fill(id, 3e18), "expired blocked");
        (, uint8 reasons,) = vault.preview(id, 3e18);
        assertEq(reasons, 8, "reason = expired");
    }

    function test_multipleReasons() public {
        vm.prank(agent);
        uint256 id = vault.postIntent(user, 600e6, address(scam), 2e18, uint64(block.timestamp + 60));
        vm.warp(block.timestamp + 61);
        (, uint8 reasons,) = vault.preview(id, 1e18);
        assertEq(reasons, 15, "all four reasons");
    }

    function test_onlyUserOrAgentCanPost() public {
        vm.prank(solver);
        vm.expectRevert(GuardVault.NotAllowed.selector);
        vault.postIntent(user, 1e6, address(okb), 1, uint64(block.timestamp + 60));
    }

    function test_agentCannotWithdraw() public {
        vm.prank(agent);
        vm.expectRevert(GuardVault.Insufficient.selector);
        vault.withdraw(address(usdt), 1e6);
        vm.prank(user);
        vault.withdraw(address(usdt), 1e6);
        assertEq(usdt.balanceOf(user), 1e6, "user withdraws");
    }

    function test_badRulesRejected() public {
        vm.startPrank(user);
        vm.expectRevert(GuardVault.BadRules.selector);
        vault.setGuard(address(usdt), MASK | 1, CAP, UNIT, agent); // token 0 allowed
        vm.expectRevert(GuardVault.BadRules.selector);
        vault.setGuard(address(usdt), MASK, 255, UNIT, agent);     // cap 255
        vm.expectRevert(GuardVault.BadRules.selector);
        vault.setGuard(address(usdt), MASK, 0, UNIT, agent);       // cap 0
        vm.stopPrank();
    }

    function test_setupFeeRequired() public {
        address bob = address(0xB0B);
        vm.prank(bob);
        vm.expectRevert(GuardVault.Insufficient.selector);
        vault.setGuard(address(usdt), MASK, CAP, UNIT, agent);
    }

    function test_cannotFillTwice() public {
        uint256 id = _post(100e6, address(okb), 1e18);
        assertTrue(_fill(id, 1e18), "first");
        vm.prank(solver);
        vm.expectRevert(GuardVault.Done.selector);
        vault.fill(id, 1e18);
    }

    function test_changingUnitDoesNotResetCap() public {
        for (uint256 i = 0; i < 4; i++) assertTrue(_fill(_post(100e6, address(okb), 1), 1), "fill");
        vm.prank(user);
        vault.setGuard(address(usdt), MASK, CAP, UNIT * 100, agent);
        assertTrue(!_fill(_post(1e6, address(okb), 1), 1), "re-denominated spend still at cap today");
    }

    function test_scaleOut() public view {
        assertEq(vault.scaleOut(2e18, 2e18), 200, "eq");
        assertEq(vault.scaleOut(2e18 - 1, 2e18), 199, "just under");
        assertEq(vault.scaleOut(4e18, 2e18), 255, "clamp");
        assertEq(vault.scaleOut(type(uint256).max, 1), 255, "no overflow");
    }

    function test_previewTradeMatchesCircuit() public view {
        (bool allow, uint8 reasons,,) = vault.previewTrade(user, 100e6, address(okb), 2e18, 2e18);
        assertTrue(allow, "allow");
        assertEq(reasons, 0, "no reasons");
        (allow, reasons,,) = vault.previewTrade(user, 100e6, address(scam), 2e18, 1e18);
        assertEq(reasons, 5, "output + token");
    }
}
