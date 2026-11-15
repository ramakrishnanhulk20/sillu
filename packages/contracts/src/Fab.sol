// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Address} from "@openzeppelin/contracts/utils/Address.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {IERC1155Receiver} from "@openzeppelin/contracts/token/ERC1155/IERC1155Receiver.sol";
import {ICircuits, ITransistors} from "./interfaces/ITapeOut.sol";
import {LessonBook} from "./LessonBook.sol";
import {Grader, IChipRecords} from "./Grader.sol";
import {NetlistReader} from "./NetlistReader.sol";

/// @title Fab
/// @notice The only door to a Sillu chip. It buys exactly the parts a design burns, tapes the chip
///         out on the Sillu processor, records who made it, hands the chip to its maker and sends
///         it to the Grader, all in one transaction.
/// @dev Two ways in. Paid: a learner calls tapeOut with the lesson's price in OKB. Free: the relay
///      calls tapeOutSponsored with a design the learner signed, for a lesson marked free.
///
///      Money. The Fab pays TapeOut's fees from two floats: BEM for parts (its whole BEM balance)
///      and OKB for the tape-out fee on free chips. It keeps three ledgers that never mix: OKB
///      income, OKB float and BEM float (M1). The operator can move income and float to one payout
///      address fixed at deploy and nowhere else (M2).
///
///      The operator sets prices, the free list, the daily free cap, the relay, the BEM ceiling and
///      the pause. No setting can touch who made a chip, a result or a lesson.
contract Fab is Ownable2Step, Pausable, ReentrancyGuard, EIP712, IERC1155Receiver, IChipRecords {
    using SafeERC20 for IERC20;
    using SafeCast for uint256;

    /// @notice What a learner signs to have the relay tape out a free lesson for them.
    /// @param learner The signer, who becomes the chip's maker.
    /// @param lessonId The lesson.
    /// @param netlistHash keccak256 of the exact netlist bytes.
    /// @param nIn Input pins.
    /// @param nOut Output pins.
    /// @param nonce The learner's count of free tries used for this lesson when signing.
    /// @param deadline Last second, as a block timestamp, at which the signature is good.
    struct Design {
        address learner;
        uint256 lessonId;
        bytes32 netlistHash;
        uint32 nIn;
        uint32 nOut;
        uint256 nonce;
        uint256 deadline;
    }

    struct ChipRecord {
        address maker;
        uint64 lessonId;
    }

    /// @notice The EIP-712 type of Design.
    bytes32 public constant DESIGN_TYPEHASH = keccak256(
        "Design(address learner,uint256 lessonId,bytes32 netlistHash,uint32 nIn,uint32 nOut,uint256 nonce,uint256 deadline)"
    );

    /// @notice The most free tries per learner per lesson any Fab can be deployed with (S7).
    uint256 public constant MAX_FREE_TRIES = 10;

    uint256 private constant IDLE = 1;
    uint256 private constant BUYING = 2;

    /// @notice The Sillu processor's circuits contract. Every chip is taped out here and nowhere else.
    ICircuits public immutable circuits;
    /// @notice The Sillu processor's parts contract.
    ITransistors public immutable parts;
    /// @notice The BEM token parts are paid in.
    IERC20 public immutable bem;
    /// @notice Where lessons are read from.
    LessonBook public immutable book;
    /// @notice Where every chip is sent to be graded.
    Grader public immutable grader;
    /// @notice The only address income and float can be withdrawn to.
    address public immutable payout;
    /// @notice Free chips one learner may make for one free lesson.
    uint256 public immutable freeTriesPerLesson;

    uint256 private immutable NAND;
    uint256 private immutable LATCH;

    /// @notice The only address allowed to call tapeOutSponsored. Zero closes the free path.
    address public relay;
    /// @notice Most free chips per day, across all learners.
    uint64 public dailyFreeCap;
    /// @notice The day, in days since 1970 UTC, that freeChipsToday counts.
    uint64 public freeDay;
    /// @notice Free chips made on freeDay.
    uint64 public freeChipsToday;
    /// @notice Most BEM one chip's parts may cost. Zero refuses every chip that burns parts.
    uint256 public maxBemPerChip;
    /// @notice OKB earned from lesson prices, after TapeOut's tape-out fee.
    uint256 public okbIncome;
    /// @notice OKB set aside to pay the tape-out fee on free chips.
    uint256 public okbFloat;

    /// @notice What a learner pays for a chip of a lesson, in OKB. Zero means not for sale.
    mapping(uint256 lessonId => uint256 price) public priceOf;
    /// @notice Whether the relay may tape out a lesson for free.
    mapping(uint256 lessonId => bool) public isFree;
    /// @notice Free chips a learner has made for a lesson, which is also the nonce their next
    ///         signature for that lesson must carry.
    mapping(address learner => mapping(uint256 lessonId => uint256)) public freeTriesUsed;

    mapping(uint256 circuitId => ChipRecord) private _chips;
    uint256 private _purchase = IDLE;

    /// @notice Emitted for every chip made through the Fab.
    /// @param maker The chip's maker: the caller on the paid path, the signer on the free path.
    /// @param lessonId The lesson it was made for.
    /// @param circuitId The chip.
    /// @param sponsored True when the float paid.
    /// @param nandParts NAND parts bought and burned.
    /// @param latchParts LATCH parts bought and burned.
    event ChipTapedOut(
        address indexed maker,
        uint256 indexed lessonId,
        uint256 indexed circuitId,
        bool sponsored,
        uint256 nandParts,
        uint256 latchParts
    );

    /// @notice Emitted when a lesson's price changes.
    /// @param lessonId The lesson.
    /// @param price The new price in OKB wei, zero when taken off sale.
    event PriceSet(uint256 indexed lessonId, uint256 price);

    /// @notice Emitted when a lesson is marked free through the relay, or not.
    /// @param lessonId The lesson.
    /// @param free Whether the float pays for it.
    event FreeSet(uint256 indexed lessonId, bool free);

    /// @notice Emitted when the daily cap on free chips changes.
    /// @param chips The new cap.
    event DailyFreeCapSet(uint64 chips);

    /// @notice Emitted when the relay changes.
    /// @param relay The new relay, zero when the free path is closed.
    event RelaySet(address indexed relay);

    /// @notice Emitted when the ceiling on one chip's BEM cost changes.
    /// @param amount The new ceiling in BEM base units.
    event MaxBemPerChipSet(uint256 amount);

    /// @notice Emitted when OKB joins the float.
    /// @param from Who sent it, or this contract for OKB that arrived without a call.
    /// @param amount How much, in wei.
    event OkbFloatFunded(address indexed from, uint256 amount);

    /// @notice Emitted when income is sent to the payout address.
    /// @param amount How much, in wei.
    event IncomeWithdrawn(uint256 amount);

    /// @notice Emitted when float is sent to the payout address.
    /// @param okb How much OKB, in wei.
    /// @param bem How much BEM, in base units.
    event FloatWithdrawn(uint256 okb, uint256 bem);

    /// @notice Emitted when a stray token is swept to the payout address.
    /// @param token The token.
    /// @param amount How much.
    event Rescued(address indexed token, uint256 amount);

    error ZeroAddress();
    error WiringMismatch();
    error RenounceDisabled();
    error BadFreeTries(uint256 tries);
    error LessonNotGradedInTapeOut(uint256 lessonId);
    error NotForSale(uint256 lessonId);
    error WrongPrice(uint256 price, uint256 sent);
    error PriceBelowTapeOutFee(uint256 price, uint256 fee);
    error OnlyRelay();
    error LessonNotFree(uint256 lessonId);
    error SignatureExpired(uint256 deadline);
    error NetlistHashMismatch();
    error WrongSigner(address signer);
    error StaleSignature(uint256 expected, uint256 got);
    error AlreadyPassed(uint256 lessonId);
    error NoFreeTriesLeft(uint256 lessonId);
    error DailyFreeCapReached();
    error LessonRetired(uint256 lessonId);
    error PinMismatch();
    error NetlistTooLong(uint256 length, uint32 limit);
    error TooManyParts(uint256 parts, uint32 limit);
    error BemCostAboveCeiling(uint256 cost, uint256 ceiling);
    error BemFloatTooLow(uint256 cost, uint256 float);
    error OkbFloatTooLow(uint256 fee, uint256 float);
    error BemCostMismatch(uint256 expected, uint256 spent);
    error UnexpectedParts();
    error PartsNotBurned();
    error ChipNotReceived(uint256 circuitId);
    error ChipNotDelivered(uint256 circuitId);
    error AmountAboveLedger();
    error NothingToMove();
    error BemIsTheFloat();

    /// @notice Fixes the processor, the LessonBook, the Grader and the payout address for good.
    /// @dev The Grader must already name this contract as its Fab and share the processor and the
    ///      LessonBook, which is checked here, so a deployment whose addresses were predicted
    ///      wrongly cannot exist.
    /// @param circuits_ The Sillu processor's circuits contract.
    /// @param book_ The LessonBook.
    /// @param grader_ The Grader, deployed with this contract's address as its Fab.
    /// @param payout_ The one address income and float can be withdrawn to.
    /// @param operator_ The address allowed to change settings and withdraw.
    /// @param freeTriesPerLesson_ Free chips one learner may make for one free lesson, 1 to
    ///        MAX_FREE_TRIES. Anything else reverts with BadFreeTries.
    constructor(
        ICircuits circuits_,
        LessonBook book_,
        Grader grader_,
        address payout_,
        address operator_,
        uint256 freeTriesPerLesson_
    ) Ownable(operator_) EIP712("Sillu Fab", "1") {
        if (address(circuits_) == address(0) || address(book_) == address(0) || payout_ == address(0)) {
            revert ZeroAddress();
        }
        if (freeTriesPerLesson_ == 0 || freeTriesPerLesson_ > MAX_FREE_TRIES) revert BadFreeTries(freeTriesPerLesson_);
        ITransistors parts_ = ITransistors(circuits_.transistors());
        if (parts_.circuits() != address(circuits_)) revert WiringMismatch();
        if (
            grader_.fab() != address(this) || address(grader_.circuits()) != address(circuits_)
                || address(grader_.book()) != address(book_)
        ) revert WiringMismatch();
        circuits = circuits_;
        parts = parts_;
        bem = IERC20(parts_.BEM());
        book = book_;
        grader = grader_;
        payout = payout_;
        freeTriesPerLesson = freeTriesPerLesson_;
        NAND = parts_.NAND();
        LATCH = parts_.LATCH();
    }

    /// @notice Tapes out a chip for a lesson, paid by the caller, who becomes its maker.
    /// @dev Takes exactly the lesson's price: any other amount reverts, so a price that changed
    ///      between quote and send costs nothing (P1). Of the price, TapeOut's tape-out fee goes on
    ///      to TapeOut and the rest is income (P2). The parts are paid from the BEM float; if it
    ///      cannot cover them, nothing is spent or charged (P3). Reverts when paused, when the
    ///      lesson is unknown, retired or not for sale, when the pins or limits do not fit the
    ///      lesson, and for every reason the Grader refuses a chip. Emits ChipTapedOut.
    /// @param lessonId The lesson.
    /// @param netlist The design, in TapeOut's netlist format.
    /// @param nIn Input pins. Must equal the lesson's.
    /// @param nOut Output pins. Must equal the lesson's.
    /// @return circuitId The new chip, already in the caller's wallet.
    function tapeOut(uint256 lessonId, bytes calldata netlist, uint32 nIn, uint32 nOut)
        external
        payable
        nonReentrant
        whenNotPaused
        returns (uint256 circuitId)
    {
        uint256 price = priceOf[lessonId];
        if (price == 0) revert NotForSale(lessonId);
        if (msg.value != price) revert WrongPrice(price, msg.value);
        uint256 fee = circuits.TAPEOUT_FEE();
        if (price < fee) revert PriceBelowTapeOutFee(price, fee);
        okbIncome += price - fee;
        circuitId = _make(msg.sender, lessonId, netlist, nIn, nOut, fee, false);
    }

    /// @notice Tapes out a free lesson's chip for the learner who signed the design. The float pays.
    /// @dev Relay only, and only for a lesson marked free, so the relay's identity checks cannot be
    ///      skipped (S2). The signature must be the learner's own EIP-712 signature over the lesson,
    ///      the hash of these exact netlist bytes, the pins, a nonce and a deadline. The nonce must
    ///      equal freeTriesUsed for this learner and lesson, else StaleSignature: a signature spends
    ///      once, and dies as soon as any later one of that learner for that lesson is accepted
    ///      (S1). Each learner has freeTriesPerLesson tries per free lesson and none once they have
    ///      passed it (S7), and all learners together are held to dailyFreeCap chips a day (S2).
    ///      Contract wallets cannot sign: only a plain 65-byte signature is accepted, so that no
    ///      code of the learner's runs. Emits ChipTapedOut.
    /// @param design What the learner signed.
    /// @param signature The learner's signature over it.
    /// @param netlist The design. Its hash must equal design.netlistHash.
    /// @return circuitId The new chip, already in the learner's wallet.
    function tapeOutSponsored(Design calldata design, bytes calldata signature, bytes calldata netlist)
        external
        nonReentrant
        whenNotPaused
        returns (uint256 circuitId)
    {
        if (msg.sender != relay) revert OnlyRelay();
        uint256 lessonId = design.lessonId;
        if (!isFree[lessonId]) revert LessonNotFree(lessonId);
        // A deadline in seconds: the few seconds a block producer can shift the clock do not matter.
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp > design.deadline) revert SignatureExpired(design.deadline);
        if (keccak256(netlist) != design.netlistHash) revert NetlistHashMismatch();

        address learner = ECDSA.recoverCalldata(designDigest(design), signature);
        if (learner != design.learner) revert WrongSigner(learner);
        uint256 used = freeTriesUsed[learner][lessonId];
        if (design.nonce != used) revert StaleSignature(used, design.nonce);

        if (grader.passOf(learner, lessonId) != 0) revert AlreadyPassed(lessonId);
        if (used >= freeTriesPerLesson) revert NoFreeTriesLeft(lessonId);
        freeTriesUsed[learner][lessonId] = used + 1;
        _countFreeChip();

        uint256 fee = circuits.TAPEOUT_FEE();
        if (okbFloat < fee) revert OkbFloatTooLow(fee, okbFloat);
        okbFloat -= fee;
        circuitId = _make(learner, lessonId, netlist, design.nIn, design.nOut, fee, true);
    }

    /// @notice Adds OKB to the float that pays the tape-out fee on free chips. Anyone may.
    /// @dev Emits OkbFloatFunded. The BEM float needs no call: send BEM to this contract.
    function fundOkbFloat() external payable nonReentrant {
        okbFloat += msg.value;
        emit OkbFloatFunded(msg.sender, msg.value);
    }

    /// @notice Moves OKB that reached this contract without a call (a forced send) into the float.
    /// @dev Anyone may. Reverts with NothingToMove when every wei is already on a ledger.
    function creditStrayOkb() external nonReentrant {
        uint256 stray = address(this).balance - okbIncome - okbFloat;
        if (stray == 0) revert NothingToMove();
        okbFloat += stray;
        emit OkbFloatFunded(address(this), stray);
    }

    /// @notice Sets what a learner pays for a chip of a lesson. Zero takes it off sale.
    /// @dev Operator only. Reverts for an unknown lesson, and for a price below TapeOut's tape-out
    ///      fee, which the price must cover.
    /// @param lessonId The lesson.
    /// @param price The price in OKB wei.
    function setPrice(uint256 lessonId, uint256 price) external nonReentrant onlyOwner {
        if (!book.lessonExists(lessonId)) revert LessonBook.UnknownLesson(lessonId);
        if (price != 0) {
            uint256 fee = circuits.TAPEOUT_FEE();
            if (price < fee) revert PriceBelowTapeOutFee(price, fee);
        }
        priceOf[lessonId] = price;
        emit PriceSet(lessonId, price);
    }

    /// @notice Marks a lesson as free through the relay, or not.
    /// @dev Operator only. Reverts for an unknown lesson, and with LessonNotGradedInTapeOut when
    ///      marking free a lesson that samples its runs: a free chip must be graded inside its own
    ///      tape-out, so the relay never has to send a grading call (R6). Unmarking always works.
    /// @param lessonId The lesson.
    /// @param free Whether the float pays for it.
    function setFree(uint256 lessonId, bool free) external nonReentrant onlyOwner {
        if (!book.lessonExists(lessonId)) revert LessonBook.UnknownLesson(lessonId);
        if (free && book.lesson(lessonId).tests != 0) revert LessonNotGradedInTapeOut(lessonId);
        isFree[lessonId] = free;
        emit FreeSet(lessonId, free);
    }

    /// @notice Sets the most free chips per day across all learners.
    /// @dev Operator only. This is what a stolen relay key or a swarm of wallets can cost in a day.
    /// @param chips The cap. Zero closes the free path.
    function setDailyFreeCap(uint64 chips) external nonReentrant onlyOwner {
        dailyFreeCap = chips;
        emit DailyFreeCapSet(chips);
    }

    // Zero is a setting here, not a mistake: it closes the free path.
    // forge-lint: disable-start(missing-zero-check)

    /// @notice Sets the only address allowed to call tapeOutSponsored.
    /// @dev Operator only.
    /// @param relay_ The relay. Zero closes the free path.
    function setRelay(address relay_) external nonReentrant onlyOwner {
        relay = relay_;
        emit RelaySet(relay_);
    }

    // forge-lint: disable-end(missing-zero-check)

    /// @notice Sets the most BEM one chip's parts may cost (M6).
    /// @dev Operator only. TapeOut's parts contract is unpublished; this stands between a fee that
    ///      moves and the float.
    /// @param amount The ceiling in BEM base units.
    function setMaxBemPerChip(uint256 amount) external nonReentrant onlyOwner {
        maxBemPerChip = amount;
        emit MaxBemPerChipSet(amount);
    }

    /// @notice Stops new chips on both paths. Withdrawals and grading are not affected.
    /// @dev Operator only.
    function pause() external nonReentrant onlyOwner {
        _pause();
    }

    /// @notice Lets chips be made again.
    /// @dev Operator only.
    function unpause() external nonReentrant onlyOwner {
        _unpause();
    }

    /// @notice Sends OKB income to the payout address.
    /// @dev Operator only. Reverts with AmountAboveLedger beyond what the income ledger holds.
    /// @param amount How much, in wei.
    function withdrawIncome(uint256 amount) external nonReentrant onlyOwner {
        if (amount > okbIncome) revert AmountAboveLedger();
        okbIncome -= amount;
        emit IncomeWithdrawn(amount);
        Address.sendValue(payable(payout), amount);
    }

    /// @notice Sends float to the payout address.
    /// @dev Operator only. Reverts with AmountAboveLedger beyond the OKB float ledger; the BEM
    ///      transfer reverts beyond the balance.
    /// @param okb How much OKB float, in wei.
    /// @param bemAmount How much BEM, in base units.
    function withdrawFloat(uint256 okb, uint256 bemAmount) external nonReentrant onlyOwner {
        if (okb > okbFloat) revert AmountAboveLedger();
        okbFloat -= okb;
        emit FloatWithdrawn(okb, bemAmount);
        if (bemAmount != 0) bem.safeTransfer(payout, bemAmount);
        if (okb != 0) Address.sendValue(payable(payout), okb);
    }

    /// @notice Sends any other token that reached this contract to the payout address. Anyone may.
    /// @dev BEM is refused: it is the float, and only the operator moves it.
    /// @param token The token to sweep.
    function rescue(IERC20 token) external nonReentrant {
        if (address(token) == address(bem)) revert BemIsTheFloat();
        uint256 amount = token.balanceOf(address(this));
        if (amount == 0) revert NothingToMove();
        emit Rescued(address(token), amount);
        token.safeTransfer(payout, amount);
    }

    /// @notice Disabled: with no operator the floats could never be withdrawn.
    function renounceOwnership() public pure override {
        revert RenounceDisabled();
    }

    /// @notice Accepts parts only from the Sillu parts contract, minted to the Fab in a purchase the
    ///         Fab itself started (S6). Everything else is refused.
    /// @param operator Who triggered the mint. Must be the Fab.
    /// @param from Where the parts came from. Must be zero, a mint.
    /// @return The ERC-1155 acceptance value.
    function onERC1155Received(address operator, address from, uint256, uint256, bytes calldata)
        external
        view
        returns (bytes4)
    {
        if (msg.sender != address(parts) || _purchase != BUYING || operator != address(this) || from != address(0)) {
            revert UnexpectedParts();
        }
        return IERC1155Receiver.onERC1155Received.selector;
    }

    /// @notice Always reverts: the Fab never takes a batch of parts.
    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        revert UnexpectedParts();
    }

    /// @notice ERC-165.
    /// @param interfaceId The interface to check.
    /// @return True for ERC-1155 receiver and ERC-165.
    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == type(IERC1155Receiver).interfaceId || interfaceId == type(IERC165).interfaceId;
    }

    /// @notice Who made a chip, and for which lesson. The Grader reads this and nothing else for a
    ///         chip's maker (G8).
    /// @param circuitId The chip.
    /// @return maker The maker, zero if the Fab did not make the chip.
    /// @return lessonId The lesson it was made for.
    function chipOf(uint256 circuitId) external view returns (address maker, uint256 lessonId) {
        ChipRecord storage c = _chips[circuitId];
        return (c.maker, c.lessonId);
    }

    /// @notice The maker of a chip.
    /// @param circuitId The chip.
    /// @return The maker, zero if the Fab did not make the chip.
    function makerOf(uint256 circuitId) external view returns (address) {
        return _chips[circuitId].maker;
    }

    /// @notice The lesson a chip was made for.
    /// @param circuitId The chip.
    /// @return The lesson id, zero if the Fab did not make the chip.
    function lessonOf(uint256 circuitId) external view returns (uint256) {
        return _chips[circuitId].lessonId;
    }

    /// @notice Free chips a learner can still make for a lesson.
    /// @param learner The learner.
    /// @param lessonId The lesson.
    /// @return Zero when the lesson is not free, the learner has passed it, or the tries are spent.
    function freeTriesLeft(address learner, uint256 lessonId) external view returns (uint256) {
        if (!isFree[lessonId] || grader.passOf(learner, lessonId) != 0) return 0;
        uint256 used = freeTriesUsed[learner][lessonId];
        return used >= freeTriesPerLesson ? 0 : freeTriesPerLesson - used;
    }

    /// @notice The digest a learner signs for a design, under this contract's EIP-712 domain.
    /// @param design The design.
    /// @return The digest.
    function designDigest(Design calldata design) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    DESIGN_TYPEHASH,
                    design.learner,
                    design.lessonId,
                    design.netlistHash,
                    design.nIn,
                    design.nOut,
                    design.nonce,
                    design.deadline
                )
            )
        );
    }

    function _countFreeChip() private {
        uint64 today = (block.timestamp / 1 days).toUint64();
        uint64 made = today == freeDay ? freeChipsToday : 0;
        if (made >= dailyFreeCap) revert DailyFreeCapReached();
        freeDay = today;
        freeChipsToday = made + 1;
    }

    /// The one path both doors share. Nothing is bought until the chip is known to fit its lesson
    /// (S3), the parts bought are exactly the parts burned (S4), and the chip recorded is the one
    /// this tape-out returned, in its maker's wallet before the Grader sees it (S5).
    function _make(
        address maker,
        uint256 lessonId,
        bytes calldata netlist,
        uint32 nIn,
        uint32 nOut,
        uint256 fee,
        bool sponsored
    ) private returns (uint256 circuitId) {
        LessonBook.Lesson memory lesson = book.lesson(lessonId);
        if (lesson.retired) revert LessonRetired(lessonId);
        if (nIn != lesson.nIn || nOut != lesson.nOut) revert PinMismatch();
        if (netlist.length > lesson.maxNetlistBytes) revert NetlistTooLong(netlist.length, lesson.maxNetlistBytes);
        (uint256 nands, uint256 latches,) = NetlistReader.count(netlist);
        if (nands + latches > lesson.maxParts) revert TooManyParts(nands + latches, lesson.maxParts);

        {
            // Measured against what the Fab already held, so a part that reached it some other way
            // can never stop every later tape-out, while a part bought and not burned still reverts.
            uint256 nandsHeld = parts.balanceOf(address(this), NAND);
            uint256 latchesHeld = parts.balanceOf(address(this), LATCH);
            _buyParts(nands, latches);
            circuitId = circuits.tapeout{value: fee}(netlist, nIn, nOut);
            // Exact is the point: a balance that moved either way means the count was wrong.
            // forge-lint: disable-start(incorrect-strict-equality)
            if (
                parts.balanceOf(address(this), NAND) != nandsHeld
                    || parts.balanceOf(address(this), LATCH) != latchesHeld
            ) revert PartsNotBurned();
            // forge-lint: disable-end(incorrect-strict-equality)
        }
        if (_chips[circuitId].maker != address(0) || circuits.ownerOf(circuitId) != address(this)) {
            revert ChipNotReceived(circuitId);
        }

        _chips[circuitId] = ChipRecord({maker: maker, lessonId: lessonId.toUint64()});
        // The chip's id exists only once TapeOut has returned it, so this cannot be emitted sooner.
        // Every entry point that changes state shares one reentrancy guard.
        // forge-lint: disable-next-line(reentrancy-events)
        emit ChipTapedOut(maker, lessonId, circuitId, sponsored, nands, latches);

        // A plain transfer: no receiver hook, so no code of the maker's runs.
        circuits.transferFrom(address(this), maker, circuitId);
        if (circuits.ownerOf(circuitId) != maker) revert ChipNotDelivered(circuitId);

        // The verdict is read from the Grader, which records and emits it.
        // forge-lint: disable-next-line(unused-return)
        grader.submit(circuitId, netlist);
    }

    /// Buys exactly `nands` NAND and `latches` LATCH parts at the price and fee the processor
    /// reports in this call, and refuses a cost above the operator's ceiling (M6). The processor is
    /// approved for that cost and not a unit more, and must take all of it: anything left of the
    /// approval means it charged a different sum than it reported, and the call reverts (S4).
    function _buyParts(uint256 nands, uint256 latches) private {
        if (nands == 0 && latches == 0) return;
        uint256 purchases = (nands == 0 ? 0 : 1) + (latches == 0 ? 0 : 1);
        uint256 cost = parts.mintPrice() * (nands + latches) + parts.protocolFee() * purchases;
        if (cost > maxBemPerChip) revert BemCostAboveCeiling(cost, maxBemPerChip);
        uint256 held = bem.balanceOf(address(this));
        if (held < cost) revert BemFloatTooLow(cost, held);

        bem.forceApprove(address(parts), cost);
        // A lock held for the length of this purchase, like the reentrancy guard: no event.
        // forge-lint: disable-next-line(missing-events-access-control)
        _purchase = BUYING;
        if (nands != 0) parts.mint(NAND, nands);
        if (latches != 0) parts.mint(LATCH, latches);
        _purchase = IDLE;

        uint256 unspent = bem.allowance(address(this), address(parts));
        if (unspent != 0) revert BemCostMismatch(cost, cost - unspent);
    }
}
