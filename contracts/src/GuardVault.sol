// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Hackathon prototype. Not audited. Demo tokens only.

interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// TapeOut processor (X Layer). eval() runs a taped-out NAND circuit.
/// Input bit i = byte i/8, bit i%8 (LSB first); output bit i likewise.
interface IProcessor {
    function eval(uint256 circuitId, bytes calldata input) external view returns (bytes memory);
}

/// @title GuardVault
/// @notice Holds a user's funds and only lets an agent's trade settle if the
///         on-chain guard circuit says ALLOW. Rules come from the user's stored
///         guard, never from the solver.
contract GuardVault {
    // ---------------------------------------------------------------- config
    IProcessor public immutable processor;
    uint256 public immutable circuitId;

    address public owner;
    address public treasury;
    uint16 public feeBps = 2; // 0.02% of amountOut, paid by the solver on top
    uint16 public constant MAX_FEE_BPS = 100;
    uint256 public setupFee;

    uint8 public constant MIN_UNITS = 200; // the user's minimum scales to 200

    // Reason bits used in Blocked events and preview().
    uint8 public constant R_OUTPUT = 1;
    uint8 public constant R_CAP = 2;
    uint8 public constant R_TOKEN = 4;
    uint8 public constant R_EXPIRED = 8;

    struct Guard {
        address agent;      // may post intents for the user
        address baseToken;  // the token the user spends; the daily cap counts it
        uint16 allowMask;   // bit n = 1: token id n may be bought (bit 0 must be 0)
        uint8 capUnits;     // daily cap in spend units, 1..254
        bool active;
        uint64 day;         // day index of spentUnits
        uint256 spendUnit;  // base-token amount per spend unit
        uint256 spentUnits; // units spent on `day`
    }

    struct Intent {
        address user;
        address tokenIn;
        uint256 amountIn;
        address tokenOut;
        uint256 minOut;
        uint64 deadline;
        bool done;
    }

    mapping(address => uint8) public tokenId;     // 1..15; 0 = unknown
    mapping(uint8 => address) public tokenAt;
    mapping(address => Guard) public guards;
    mapping(address => mapping(address => uint256)) public balances; // user => token => amount
    Intent[] public intents;

    uint256 private _lock = 1;

    // ---------------------------------------------------------------- events
    event TokenRegistered(address indexed token, uint8 id);
    event GuardSet(address indexed user, address baseToken, uint16 allowMask, uint8 capUnits, uint256 spendUnit, address agent);
    event Deposited(address indexed user, address indexed token, uint256 amount);
    event Withdrawn(address indexed user, address indexed token, uint256 amount);
    event IntentPosted(uint256 indexed id, address indexed user, address indexed by, address tokenOut, uint256 amountIn, uint256 minOut, uint64 deadline);
    event IntentCancelled(uint256 indexed id);
    event Approved(uint256 indexed id, address indexed solver, uint256 amountOut, uint256 fee, uint8 circuitOut);
    /// reasons: bit0 output, bit1 cap, bit2 token, bit3 expired
    event Blocked(uint256 indexed id, address indexed solver, uint256 amountOut, uint8 reasons, uint8 circuitOut);

    error NotOwner();
    error NotAllowed();
    error BadRules();
    error BadIntent();
    error Done();
    error Insufficient();
    error TransferFailed();
    error Reentrancy();
    error EmptyEval();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(address processor_, uint256 circuitId_, address treasury_, uint256 setupFee_) {
        processor = IProcessor(processor_);
        circuitId = circuitId_;
        owner = msg.sender;
        treasury = treasury_;
        setupFee = setupFee_;
    }

    // ---------------------------------------------------------------- admin
    function registerToken(address token, uint8 id) external onlyOwner {
        if (id == 0 || id > 15 || tokenAt[id] != address(0) || tokenId[token] != 0 || token == address(0)) revert BadRules();
        tokenId[token] = id;
        tokenAt[id] = token;
        emit TokenRegistered(token, id);
    }

    function setFees(uint16 feeBps_, uint256 setupFee_) external onlyOwner {
        if (feeBps_ > MAX_FEE_BPS) revert BadRules();
        feeBps = feeBps_;
        setupFee = setupFee_;
    }

    function setTreasury(address t) external onlyOwner { treasury = t; }
    function transferOwnership(address o) external onlyOwner { owner = o; }

    // ---------------------------------------------------------------- user
    /// @notice Save or update your rules. The setup fee is charged once.
    function setGuard(address baseToken, uint16 allowMask, uint8 capUnits, uint256 spendUnit, address agent) external payable {
        if (capUnits == 0 || capUnits > 254 || spendUnit == 0 || (allowMask & 1) != 0 || baseToken == address(0)) revert BadRules();
        Guard storage g = guards[msg.sender];
        if (!g.active) {
            if (msg.value < setupFee) revert Insufficient();
            g.active = true;
        }
        if (g.baseToken != baseToken || g.spendUnit != spendUnit) {
            // Re-denominate today's spend conservatively: count it as already at the cap.
            if (g.day == _today() && g.spentUnits > 0) g.spentUnits = 255;
        }
        g.baseToken = baseToken;
        g.allowMask = allowMask;
        g.capUnits = capUnits;
        g.spendUnit = spendUnit;
        g.agent = agent;
        if (msg.value > 0) {
            (bool ok,) = treasury.call{value: msg.value}("");
            if (!ok) revert TransferFailed();
        }
        emit GuardSet(msg.sender, baseToken, allowMask, capUnits, spendUnit, agent);
    }

    function deposit(address token, uint256 amount) external nonReentrant {
        _pull(token, msg.sender, address(this), amount);
        balances[msg.sender][token] += amount;
        emit Deposited(msg.sender, token, amount);
    }

    /// @notice Only the user can withdraw; the agent never can.
    function withdraw(address token, uint256 amount) external nonReentrant {
        if (balances[msg.sender][token] < amount) revert Insufficient();
        balances[msg.sender][token] -= amount;
        _push(token, msg.sender, amount);
        emit Withdrawn(msg.sender, token, amount);
    }

    // ---------------------------------------------------------------- intents
    /// @notice The user or their agent asks to sell `amountIn` of the base token
    ///         for at least `minOut` of `tokenOut`, before `deadline`.
    function postIntent(address user, uint256 amountIn, address tokenOut, uint256 minOut, uint64 deadline) external returns (uint256 id) {
        Guard storage g = guards[user];
        if (msg.sender != user && msg.sender != g.agent) revert NotAllowed();
        if (!g.active || amountIn == 0 || minOut == 0 || deadline <= block.timestamp || tokenOut == address(0)) revert BadIntent();
        id = intents.length;
        intents.push(Intent(user, g.baseToken, amountIn, tokenOut, minOut, deadline, false));
        emit IntentPosted(id, user, msg.sender, tokenOut, amountIn, minOut, deadline);
    }

    function cancelIntent(uint256 id) external {
        Intent storage it = intents[id];
        if (msg.sender != it.user && msg.sender != guards[it.user].agent) revert NotAllowed();
        if (it.done) revert Done();
        it.done = true;
        emit IntentCancelled(id);
    }

    /// @notice A solver offers `amountOut` of tokenOut. The circuit checks the
    ///         offer against the user's stored rules. ALLOW settles; anything
    ///         else records a Blocked event and moves nothing.
    /// @return approved whether the fill settled
    function fill(uint256 id, uint256 amountOut) external nonReentrant returns (bool approved) {
        Intent storage it = intents[id];
        if (it.done) revert Done();
        Guard storage g = guards[it.user];

        (uint8 reasons, uint8 circuitOut, uint256 spentAfter) = _check(it, g, amountOut);
        if (reasons != 0) {
            emit Blocked(id, msg.sender, amountOut, reasons, circuitOut);
            return false;
        }

        if (balances[it.user][it.tokenIn] < it.amountIn) revert Insufficient();
        it.done = true;
        g.day = _today();
        g.spentUnits = spentAfter;
        balances[it.user][it.tokenIn] -= it.amountIn;

        uint256 fee = amountOut * feeBps / 10_000;
        // The user receives the full approved amount into their vault balance; the solver pays the fee on top.
        _pull(it.tokenOut, msg.sender, address(this), amountOut);
        balances[it.user][it.tokenOut] += amountOut;
        if (fee > 0) _pull(it.tokenOut, msg.sender, treasury, fee);
        _push(it.tokenIn, msg.sender, it.amountIn);

        emit Approved(id, msg.sender, amountOut, fee, circuitOut);
        return true;
    }

    // ---------------------------------------------------------------- views
    /// @notice Free check: what would the circuit say about this fill right now?
    function preview(uint256 id, uint256 amountOut) external view returns (bool allow, uint8 reasons, uint8 circuitOut) {
        Intent storage it = intents[id];
        (reasons, circuitOut,) = _check(it, guards[it.user], amountOut);
        allow = reasons == 0;
    }

    /// @notice Free check of a hypothetical trade for `user`, before any intent exists.
    function previewTrade(address user, uint256 amountIn, address tokenOut, uint256 minOut, uint256 amountOut)
        external
        view
        returns (bool allow, uint8 reasons, uint8 circuitOut, bytes memory input)
    {
        Guard storage g = guards[user];
        if (minOut == 0) revert BadIntent();
        uint256 spentAfter;
        (input, spentAfter) = _input(g, amountIn, tokenOut, minOut, amountOut);
        circuitOut = _eval(input);
        reasons = (circuitOut >> 1) & 7;
        allow = reasons == 0 && (circuitOut & 1) == 1;
    }

    function intentCount() external view returns (uint256) { return intents.length; }

    function spentToday(address user) external view returns (uint256) {
        Guard storage g = guards[user];
        return g.day == _today() ? g.spentUnits : 0;
    }

    // ---------------------------------------------------------------- internals
    function _check(Intent storage it, Guard storage g, uint256 amountOut)
        internal
        view
        returns (uint8 reasons, uint8 circuitOut, uint256 spentAfter)
    {
        bytes memory input;
        (input, spentAfter) = _input(g, it.amountIn, it.tokenOut, it.minOut, amountOut);
        circuitOut = _eval(input);
        reasons = (circuitOut >> 1) & 7;
        // Belt and braces: if ALLOW is 0, something failed, even if no reason bit is set.
        if ((circuitOut & 1) == 0 && reasons == 0) reasons = R_OUTPUT | R_CAP | R_TOKEN;
        if (block.timestamp > it.deadline) reasons |= R_EXPIRED;
    }

    function _input(Guard storage g, uint256 amountIn, address tokenOut, uint256 minOut, uint256 amountOut)
        internal
        view
        returns (bytes memory input, uint256 spentAfter)
    {
        uint256 spent = g.day == _today() ? g.spentUnits : 0;
        uint256 unit = g.spendUnit == 0 ? 1 : g.spendUnit;
        uint256 units = amountIn / unit + (amountIn % unit == 0 ? 0 : 1); // round up
        spentAfter = spent + (units > 255 ? 255 : units);
        input = encode(
            scaleOut(amountOut, minOut),
            MIN_UNITS,
            clamp(spentAfter),
            g.capUnits,          // 0 for a user with no guard: then any spend fails the cap
            tokenId[tokenOut],
            g.allowMask
        );
    }

    function _eval(bytes memory input) internal view returns (uint8) {
        bytes memory out = processor.eval(circuitId, input);
        if (out.length == 0) revert EmptyEval();
        return uint8(out[0]) & 0x0f;
    }

    function _today() internal view returns (uint64) { return uint64(block.timestamp / 1 days); }

    /// floor(amountOut * 200 / minOut), clamped to 255. >= 200 exactly when amountOut >= minOut.
    function scaleOut(uint256 amountOut, uint256 minOut) public pure returns (uint8) {
        if (amountOut / minOut >= 2) return 255;
        return clamp(amountOut * 200 / minOut); // amountOut < 2*minOut here, so no overflow in practice
    }

    function clamp(uint256 x) public pure returns (uint8) { return x > 255 ? 255 : uint8(x); }

    /// Circuit input layout: byte i = input bits 8i..8i+7, bit 0 least significant.
    ///  0-7 out | 8-15 min | 16-23 spent | 24-31 cap | 32-35 token | 36-51 mask
    function encode(uint8 o, uint8 m, uint8 s, uint8 c, uint8 tok, uint16 mask) public pure returns (bytes memory b) {
        b = new bytes(7);
        b[0] = bytes1(o);
        b[1] = bytes1(m);
        b[2] = bytes1(s);
        b[3] = bytes1(c);
        b[4] = bytes1(uint8(tok & 0x0f) | uint8((mask & 0x0f) << 4));
        b[5] = bytes1(uint8(mask >> 4));
        b[6] = bytes1(uint8(mask >> 12));
    }

    function _pull(address token, address from, address to, uint256 amount) internal {
        (bool ok, bytes memory r) = token.call(abi.encodeCall(IERC20.transferFrom, (from, to, amount)));
        if (!ok || (r.length != 0 && !abi.decode(r, (bool)))) revert TransferFailed();
    }

    function _push(address token, address to, uint256 amount) internal {
        (bool ok, bytes memory r) = token.call(abi.encodeCall(IERC20.transfer, (to, amount)));
        if (!ok || (r.length != 0 && !abi.decode(r, (bool)))) revert TransferFailed();
    }
}
