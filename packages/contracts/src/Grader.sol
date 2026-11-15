// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Blockhash} from "@openzeppelin/contracts/utils/Blockhash.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {ICircuits} from "./interfaces/ITapeOut.sol";
import {LessonBook} from "./LessonBook.sol";
import {Credential} from "./Credential.sol";
import {NetlistReader} from "./NetlistReader.sol";

/// @title IChipRecords
/// @notice What the Grader reads from the Fab: who made a chip, and for which lesson.
interface IChipRecords {
    /// @notice Who made a chip, and for which lesson.
    /// @param circuitId The chip to look up.
    /// @return maker The wallet the Fab recorded as the chip's maker, zero if the Fab did not make it.
    /// @return lessonId The lesson the chip was made for.
    function chipOf(uint256 circuitId) external view returns (address maker, uint256 lessonId);
}

/// @title Grader
/// @notice Runs a chip against its lesson's stored tests on chain and records the result for good.
///         Marks the first chip of each design in each lesson, and keeps the smallest passing chip
///         per lesson.
/// @dev Nobody administers this contract and a result, once written, stays.
///
///      Only the Fab can submit a chip, in the transaction that taped it out, so a chip's bytes are
///      fixed before any test for it can be known (G1, G2). A lesson that checks every stored run is
///      graded inside that transaction. A lesson that samples its runs waits for the hash of the
///      next block, then is graded by anyone, in one call or several (G3, G16).
///
///      Every run of a chip gets exactly its lesson's gas allowance. Grading stops without writing a
///      result when it cannot hand that allowance over in full, so no caller can starve a correct
///      chip into a fail (G4).
contract Grader is ReentrancyGuard {
    using SafeCast for uint256;

    /// @notice Where a chip stands.
    /// @dev Waiting: submitted, its seed block not yet used. Running: grading has begun and can be
    ///      continued. Passed, Failed and Expired are final.
    enum Status {
        None,
        Waiting,
        Running,
        Passed,
        Failed,
        Expired
    }

    struct Submission {
        address learner;
        Status status;
        uint32 lessonId;
        uint32 testsDone;
        uint64 seedBlock;
        uint32 beatsDone;
        uint32 testsTotal;
        uint32 gates;
        uint32 reuses;
        uint32 stateBits;
        bytes32 seed;
        bytes carry;
    }

    /// @notice A chip as the Grader knows it.
    /// @param learner The chip's maker, as the Fab recorded it.
    /// @param lessonId The lesson it was made for.
    /// @param status Where it stands.
    /// @param seedBlock The block whose hash picks its sampled tests, zero for a lesson that checks every run.
    /// @param testsDone Runs completed so far.
    /// @param testsTotal Runs its grading checks.
    /// @param beatsDone Beats completed inside the run in progress.
    /// @param gates Its gates, counted through reuse.
    /// @param reuses The chips reused inside it, counted at every level.
    struct Chip {
        address learner;
        uint256 lessonId;
        Status status;
        uint64 seedBlock;
        uint32 testsDone;
        uint32 testsTotal;
        uint32 beatsDone;
        uint32 gates;
        uint32 reuses;
    }

    /// @notice What a stranger needs to check a pass again.
    /// @param lessonId The lesson passed.
    /// @param circuitId The chip that passed it first for this learner.
    /// @param seedBlock The block whose hash picked the sampled tests, zero when every run was checked.
    /// @param testsRun How many runs were checked.
    /// @param gates The chip's gates, counted through reuse.
    /// @param sameDesignAs An earlier chip of this lesson with the same design, zero when this was the first.
    struct Pass {
        uint256 lessonId;
        uint256 circuitId;
        uint64 seedBlock;
        uint32 testsRun;
        uint32 gates;
        uint256 sameDesignAs;
    }

    /// @notice The smallest passing chip of a lesson.
    /// @param circuitId The chip, zero while nobody has passed.
    /// @param holder Its maker.
    /// @param gates Its gates, counted through reuse.
    struct Record {
        uint256 circuitId;
        address holder;
        uint32 gates;
    }

    struct Cursor {
        uint32 test;
        uint32 beat;
        uint32 total;
        uint256 beatGas;
        bytes32 seed;
        bytes table;
        bytes state;
        bool progressed;
    }

    /// @notice How many past block hashes X Layer serves on chain (EIP-2935).
    uint256 public constant HISTORY_WINDOW = 8191;
    /// Gas kept for the Grader's own work around one run of a chip: building the call, reading the
    /// answer, comparing it.
    uint256 private constant BEAT_OVERHEAD = 60_000;
    /// Gas kept so a call that stops early can always store where it stopped.
    uint256 private constant PAUSE_RESERVE = 60_000;
    /// Gas to write one fresh storage word, for the memory bits carried between calls.
    uint256 private constant STORAGE_WORD_GAS = 22_100;
    /// Gas kept to record a pass, issue the credential and move the record.
    uint256 private constant FINISH_RESERVE = 450_000;
    /// Gas a grading call spends before its first run: loading the lesson and its test table.
    uint256 private constant START_RESERVE = 700_000;

    /// @notice The Sillu processor's circuits contract. The only place a graded chip can live.
    ICircuits public immutable circuits;
    /// @notice Where lessons and their tests are read from.
    LessonBook public immutable book;
    /// @notice The token issued on a learner's first pass of a lesson.
    Credential public immutable credential;
    /// @notice The only address allowed to submit a chip.
    address public immutable fab;

    /// @notice The chip a learner first passed a lesson with, or zero.
    mapping(address learner => mapping(uint256 lessonId => uint256 circuitId)) public passOf;
    /// @notice The first chip submitted for a lesson with a given design. The same design in another
    ///         lesson is that lesson's own first.
    mapping(uint256 lessonId => mapping(bytes32 design => uint256 circuitId)) public firstOfDesign;
    /// @notice The earlier chip of the same lesson a chip shares its design with, or zero when it was
    ///         the first.
    mapping(uint256 circuitId => uint256 earlierCircuitId) public sameDesignAs;
    /// @notice A chip's design: its pins and records, with each reused chip stood in for by that
    ///         chip's own design, so two makers who wire the same thing from their own parts match.
    mapping(uint256 circuitId => bytes32 design) public designOf;

    mapping(uint256 circuitId => Submission) private _subs;
    mapping(address learner => uint256[] lessonIds) private _passed;
    mapping(uint256 lessonId => Record) private _records;

    /// @notice Emitted when the Fab submits a chip.
    /// @param circuitId The chip.
    /// @param learner Its maker.
    /// @param lessonId The lesson it was made for.
    /// @param sameDesignAs An earlier chip of this lesson with the same design, zero when this is the first.
    event Submitted(uint256 indexed circuitId, address indexed learner, uint256 indexed lessonId, uint256 sameDesignAs);

    /// @notice Emitted once per chip, when its result becomes final.
    /// @param circuitId The chip.
    /// @param learner Its maker.
    /// @param lessonId The lesson.
    /// @param status Passed, Failed or Expired.
    /// @param testsRun Runs checked, counting a failed one.
    /// @param failedRun On a fail, the stored run that failed.
    /// @param failedBeat On a fail, the beat inside that run.
    event Graded(
        uint256 indexed circuitId,
        address indexed learner,
        uint256 indexed lessonId,
        Status status,
        uint32 testsRun,
        uint32 failedRun,
        uint32 failedBeat
    );

    /// @notice Emitted when a grading call stops early and stores where it stopped.
    /// @param circuitId The chip.
    /// @param testsDone Runs completed.
    /// @param beatsDone Beats completed inside the next run.
    event GradingPaused(uint256 indexed circuitId, uint32 testsDone, uint32 beatsDone);

    /// @notice Emitted when a lesson's smallest passing chip changes. Between two chips with as many
    ///         gates, the record goes to the earlier submission.
    /// @param lessonId The lesson.
    /// @param circuitId The new record chip.
    /// @param holder Its maker.
    /// @param gates Its gates, counted through reuse.
    event RecordSet(uint256 indexed lessonId, uint256 indexed circuitId, address indexed holder, uint32 gates);

    error ZeroAddress();
    error WiringMismatch();
    error OnlyFab();
    error UnknownChip(uint256 circuitId);
    error AlreadySubmitted(uint256 circuitId);
    error PinMismatch(uint32 nIn, uint32 nOut);
    error TooMuchMemory(uint32 stateBits, uint32 limit);
    error TooManyGates(uint32 gates, uint32 limit);
    error TooManyReuses(uint256 reuses, uint32 limit);
    error NetlistTooLong(uint256 length, uint32 limit);
    error ForeignReuse(address processor);
    error ReuseNotPassedByMaker(uint256 circuitId);
    error MissingRequiredLesson(uint256 lessonId);
    error NothingToGrade(uint256 circuitId);
    error SeedNotReady(uint256 seedBlock);
    error SeedUnavailable(uint256 seedBlock);
    error NotEnoughGas();

    /// @notice Fixes the processor, the LessonBook, the Credential and the Fab for good.
    /// @dev The Credential must already name this contract as its issuer, which is checked here, so
    ///      a deployment whose addresses were predicted wrongly cannot exist. The Fab is deployed
    ///      next and checks the same of this contract.
    /// @param circuits_ The Sillu processor's circuits contract.
    /// @param book_ The LessonBook.
    /// @param credential_ The Credential, deployed with this contract's address as its issuer.
    /// @param fab_ The address the Fab will be deployed at.
    constructor(ICircuits circuits_, LessonBook book_, Credential credential_, address fab_) {
        if (address(circuits_) == address(0) || address(book_) == address(0) || fab_ == address(0)) {
            revert ZeroAddress();
        }
        if (credential_.grader() != address(this) || address(credential_.book()) != address(book_)) {
            revert WiringMismatch();
        }
        circuits = circuits_;
        book = book_;
        credential = credential_;
        fab = fab_;
    }

    /// @notice Takes in a chip the Fab has just taped out. A lesson that checks every run is graded
    ///         here and now; a sampled lesson waits for the next block's hash.
    /// @dev Fab only. Who made the chip and for which lesson is read back from the Fab, never taken
    ///      from an argument (G8). Before the chip runs at all, everything grading will do is
    ///      bounded: pins equal the lesson's, and memory bits, gates and reused chips, all counted
    ///      through reuse, and netlist length are within the lesson's limits (G5). Every reused
    ///      chip must sit on the Sillu processor and have passed for this same maker (G10), and the
    ///      maker must have passed every lesson this one requires (G12). Any of these failing
    ///      reverts, which undoes the tape-out. Emits Submitted, and Graded when graded here.
    /// @param circuitId The chip, as the tape-out returned it.
    /// @param netlist The exact bytes that were taped out.
    /// @return status Passed or Failed for a lesson graded here, Waiting for a sampled one.
    function submit(uint256 circuitId, bytes calldata netlist) external nonReentrant returns (Status status) {
        if (msg.sender != fab) revert OnlyFab();
        Submission storage s = _subs[circuitId];
        if (s.status != Status.None) revert AlreadySubmitted(circuitId);
        (address learner, uint256 lessonId) = IChipRecords(fab).chipOf(circuitId);
        if (learner == address(0)) revert UnknownChip(circuitId);

        LessonBook.Lesson memory lesson = book.lesson(lessonId);
        _checkSize(circuitId, s, lesson, netlist.length);
        (uint256 reuses, bytes32 design) = _lineage(netlist, learner, lesson);
        if (reuses > lesson.maxReuses) revert TooManyReuses(reuses, lesson.maxReuses);
        _checkRequired(learner, lessonId);

        uint256 earlier = firstOfDesign[lessonId][design];
        if (earlier == 0) {
            firstOfDesign[lessonId][design] = circuitId;
        } else {
            sameDesignAs[circuitId] = earlier;
        }
        designOf[circuitId] = design;

        s.learner = learner;
        s.lessonId = lessonId.toUint32();
        s.reuses = reuses.toUint32();
        s.testsTotal = lesson.tests == 0 ? lesson.runs : lesson.tests;
        emit Submitted(circuitId, learner, lessonId, earlier);

        if (lesson.tests == 0) {
            s.status = Status.Running;
            return _grade(circuitId, s, lesson, true, false);
        }
        s.status = Status.Waiting;
        s.seedBlock = (block.number + 1).toUint64();
        return Status.Waiting;
    }

    /// @notice Grades a waiting chip, or carries on where the last call stopped. Anyone may call.
    /// @dev Runs as many tests as the gas sent allows and stores its place. The result depends only
    ///      on the chip, the lesson and the seed block's hash (G4, G16). Reverts with SeedNotReady
    ///      until the seed block has passed, with SeedUnavailable if its hash cannot be read while
    ///      still inside the history window, with NotEnoughGas when the gas sent cannot move the
    ///      grading forward at all, and with NothingToGrade for a chip that is unknown or final. A
    ///      chip whose seed block has left the history window is marked Expired for good (G3).
    ///      Emits Graded on a final result and GradingPaused when it stops early.
    /// @param circuitId The chip to grade.
    /// @return status Where the chip stands after this call.
    function grade(uint256 circuitId) external nonReentrant returns (Status status) {
        Submission storage s = _subs[circuitId];
        status = s.status;
        if (status != Status.Waiting && status != Status.Running) revert NothingToGrade(circuitId);

        bool armed = false;
        if (status == Status.Waiting) {
            uint256 seedBlock = s.seedBlock;
            if (block.number <= seedBlock) revert SeedNotReady(seedBlock);
            bytes32 blockHash = Blockhash.blockHash(seedBlock);
            if (blockHash == bytes32(0)) {
                if (block.number - seedBlock <= HISTORY_WINDOW) revert SeedUnavailable(seedBlock);
                s.status = Status.Expired;
                // The only call before this is a read of a block hash.
                // forge-lint: disable-next-line(reentrancy-events)
                emit Graded(circuitId, s.learner, s.lessonId, Status.Expired, 0, 0, 0);
                return Status.Expired;
            }
            s.seed = keccak256(abi.encode(blockHash, circuitId));
            s.status = Status.Running;
            armed = true;
        }
        return _grade(circuitId, s, book.lesson(s.lessonId), false, armed);
    }

    /// @notice Where a chip stands and how far its grading has come.
    /// @param circuitId The chip.
    /// @return status Its status, None for a chip the Fab never submitted.
    /// @return testsDone Runs completed.
    /// @return testsTotal Runs its grading checks.
    function statusOf(uint256 circuitId) external view returns (Status status, uint32 testsDone, uint32 testsTotal) {
        Submission storage s = _subs[circuitId];
        return (s.status, s.testsDone, s.testsTotal);
    }

    /// @notice Everything the Grader holds about a chip.
    /// @param circuitId The chip.
    /// @return The chip, with status None if the Fab never submitted it.
    function chip(uint256 circuitId) external view returns (Chip memory) {
        Submission storage s = _subs[circuitId];
        return Chip({
            learner: s.learner,
            lessonId: s.lessonId,
            status: s.status,
            seedBlock: s.seedBlock,
            testsDone: s.testsDone,
            testsTotal: s.testsTotal,
            beatsDone: s.beatsDone,
            gates: s.gates,
            reuses: s.reuses
        });
    }

    /// @notice The maker of a chip that has passed.
    /// @param circuitId The chip.
    /// @return learner The maker, or zero if the chip has not passed.
    function passedBy(uint256 circuitId) external view returns (address learner) {
        Submission storage s = _subs[circuitId];
        return s.status == Status.Passed ? s.learner : address(0);
    }

    /// @notice The smallest passing chip of a lesson that is the first of its design there. A tie in
    ///         gates goes to the earlier submission, whichever was graded first.
    /// @param lessonId The lesson.
    /// @return The record, with circuitId zero while nobody has passed.
    function recordOf(uint256 lessonId) external view returns (Record memory) {
        return _records[lessonId];
    }

    /// @notice Every lesson a learner has passed, with what a stranger needs to check each again.
    /// @param learner The learner.
    /// @return list One entry per lesson passed, in the order they were passed.
    function passesOf(address learner) external view returns (Pass[] memory list) {
        uint256[] storage lessons = _passed[learner];
        list = new Pass[](lessons.length);
        for (uint256 i = 0; i < list.length; ++i) {
            uint256 circuitId = passOf[learner][lessons[i]];
            Submission storage s = _subs[circuitId];
            list[i] = Pass({
                lessonId: lessons[i],
                circuitId: circuitId,
                seedBlock: s.seedBlock,
                testsRun: s.testsTotal,
                gates: s.gates,
                sameDesignAs: sameDesignAs[circuitId]
            });
        }
    }

    /// @notice An upper bound on the gas one call to grade needs to finish a chip from where it stands.
    /// @dev Every run is counted at its full allowance, so a real call uses less. A caller that
    ///      cannot send this much sends what it can and calls again.
    /// @param circuitId The chip.
    /// @return The gas, or zero when there is nothing to grade.
    function gasToFinish(uint256 circuitId) external view returns (uint256) {
        Submission storage s = _subs[circuitId];
        if (s.status != Status.Waiting && s.status != Status.Running) return 0;
        LessonBook.Lesson memory lesson = book.lesson(s.lessonId);
        uint256 beatsLeft = uint256(s.testsTotal - s.testsDone) * lesson.beats - s.beatsDone;
        return START_RESERVE + beatsLeft * (uint256(lesson.gasPerBeat) + BEAT_OVERHEAD) + _beatGas(lesson, s.stateBits)
            + FINISH_RESERVE;
    }

    function _checkSize(uint256 circuitId, Submission storage s, LessonBook.Lesson memory lesson, uint256 netlistBytes)
        private
    {
        (uint32 nIn, uint32 nOut, uint32 stateBits, uint32 gates) = circuits.circuitInfo(circuitId);
        if (nIn != lesson.nIn || nOut != lesson.nOut) revert PinMismatch(nIn, nOut);
        // TapeOut counts memory through reuse, and a lesson without memory allows none.
        if (stateBits > lesson.maxStateBits) revert TooMuchMemory(stateBits, lesson.maxStateBits);
        // A memory bit is a gate, so the gate limit bounds memory too; checked on its own so that
        // this does not rest on how TapeOut counts.
        if (gates > lesson.maxGates || stateBits > lesson.maxGates) revert TooManyGates(gates, lesson.maxGates);
        if (netlistBytes > lesson.maxNetlistBytes) revert NetlistTooLong(netlistBytes, lesson.maxNetlistBytes);
        s.gates = gates;
        s.stateBits = stateBits;
    }

    /// Walks every reused chip in the netlist. Returns how many chips are reused at every level,
    /// from the counts stored when each reused chip was itself submitted, and the design.
    function _lineage(bytes calldata netlist, address learner, LessonBook.Lesson memory lesson)
        private
        view
        returns (uint256 reuses, bytes32 design)
    {
        NetlistReader.Reuse[] memory list = NetlistReader.reusesIn(netlist);
        design = keccak256(abi.encode(lesson.nIn, lesson.nOut));
        uint256 from = 0;
        for (uint256 i = 0; i < list.length; ++i) {
            NetlistReader.Reuse memory r = list[i];
            if (r.processor != address(circuits)) revert ForeignReuse(r.processor);
            Submission storage inner = _subs[r.circuitId];
            if (inner.status != Status.Passed || inner.learner != learner) revert ReuseNotPassedByMaker(r.circuitId);
            reuses += 1 + uint256(inner.reuses);
            design = keccak256(
                abi.encode(
                    design,
                    keccak256(netlist[from:r.start]),
                    designOf[r.circuitId],
                    keccak256(netlist[r.pinsAt:r.end])
                )
            );
            from = r.end;
        }
        design = keccak256(abi.encode(design, keccak256(netlist[from:])));
    }

    function _checkRequired(address learner, uint256 lessonId) private view {
        uint256[] memory required = book.requiredLessons(lessonId);
        for (uint256 i = 0; i < required.length; ++i) {
            if (passOf[learner][required[i]] == 0) revert MissingRequiredLesson(required[i]);
        }
    }

    function _grade(uint256 circuitId, Submission storage s, LessonBook.Lesson memory lesson, bool mustFinish, bool armed)
        private
        returns (Status)
    {
        Cursor memory c = Cursor({
            test: s.testsDone,
            beat: s.beatsDone,
            total: s.testsTotal,
            beatGas: _beatGas(lesson, s.stateBits),
            seed: s.seed,
            table: book.rowsOf(s.lessonId),
            state: "",
            progressed: armed
        });
        if (c.beat != 0) c.state = s.carry;

        while (c.test < c.total) {
            uint32 run = _runFor(lesson, c.seed, c.test);
            while (c.beat < lesson.beats) {
                if (gasleft() < c.beatGas) return _pause(circuitId, s, c, mustFinish);
                (bool ok, bytes memory next) = _beat(circuitId, lesson, c.table, uint256(run) * lesson.beats + c.beat, c.state);
                if (!ok) return _fail(circuitId, s, c.test, run, c.beat);
                c.state = next;
                ++c.beat;
                c.progressed = true;
            }
            c.beat = 0;
            c.state = "";
            ++c.test;
        }
        if (gasleft() < FINISH_RESERVE) return _pause(circuitId, s, c, mustFinish);
        return _pass(circuitId, s);
    }

    /// The gas that must be on hand before a run starts: the chip's allowance, the 1/64th the EVM
    /// holds back from any call, the Grader's own work, and enough to store its place afterwards.
    function _beatGas(LessonBook.Lesson memory lesson, uint256 stateBits) private pure returns (uint256) {
        uint256 allowance = lesson.gasPerBeat;
        uint256 carryWords = 1 + (stateBits + 255) / 256;
        return allowance + allowance / 63 + 1 + BEAT_OVERHEAD + PAUSE_RESERVE + STORAGE_WORD_GAS * carryWords;
    }

    /// Which stored run a test checks. The lesson's chosen runs come first, in order; the rest are
    /// picked by the seed, each on its own, so the list is the same however the grading is split.
    function _runFor(LessonBook.Lesson memory lesson, bytes32 seed, uint32 test) private pure returns (uint32) {
        if (lesson.tests == 0 || test < lesson.fixedTests) return test;
        uint256 picked = uint256(keccak256(abi.encode(seed, uint256(test)))) % (lesson.runs - lesson.fixedTests);
        return lesson.fixedTests + picked.toUint32();
    }

    /// Runs the chip for one beat with exactly the lesson's allowance and compares its outputs with
    /// the stored row. A chip that reverts or runs out inside the allowance has failed the beat.
    function _beat(uint256 circuitId, LessonBook.Lesson memory lesson, bytes memory table, uint256 row, bytes memory state)
        private
        view
        returns (bool ok, bytes memory next)
    {
        uint256 inBytes = (uint256(lesson.nIn) + 7) / 8;
        uint256 offset = row * (inBytes + (uint256(lesson.nOut) + 7) / 8);
        bytes memory inputs = new bytes(inBytes);
        for (uint256 i = 0; i < inBytes; ++i) {
            inputs[i] = table[offset + i];
        }

        // One call per beat is the work itself, bounded by the lesson before the chip first ran.
        // The answer comes from TapeOut's processor, whose code is fixed: a few bytes, sized by the
        // chip's output pins and memory bits.
        bytes memory answer;
        // forge-lint: disable-start(calls-loop)
        // forge-lint: disable-start(return-bomb)
        (ok, answer) = address(circuits).staticcall{gas: lesson.gasPerBeat}(
            lesson.stateful
                ? abi.encodeCall(ICircuits.step, (circuitId, state, inputs))
                : abi.encodeCall(ICircuits.eval, (circuitId, inputs))
        );
        // forge-lint: disable-end(return-bomb)
        // forge-lint: disable-end(calls-loop)
        if (!ok) return (false, "");

        bytes memory outputs;
        if (lesson.stateful) {
            (next, outputs) = abi.decode(answer, (bytes, bytes));
        } else {
            outputs = abi.decode(answer, (bytes));
        }
        ok = _sameBits(outputs, table, offset + inBytes, lesson.nOut);
    }

    /// Compares exactly `nBits` output pins. Bits above the last pin are ignored on both sides.
    function _sameBits(bytes memory got, bytes memory table, uint256 offset, uint256 nBits)
        private
        pure
        returns (bool)
    {
        uint256 whole = nBits / 8;
        uint256 rest = nBits % 8;
        if (got.length < whole + (rest == 0 ? 0 : 1)) return false;
        for (uint256 i = 0; i < whole; ++i) {
            if (got[i] != table[offset + i]) return false;
        }
        if (rest != 0) {
            // rest is 1 to 7, so the mask fits in a byte.
            // forge-lint: disable-next-line(unsafe-typecast)
            uint8 mask = uint8((1 << rest) - 1);
            if ((uint8(got[whole]) ^ uint8(table[offset + whole])) & mask != 0) return false;
        }
        return true;
    }

    // The three ways a grading call ends each write their result and then emit it. The calls made
    // before them are reads of the lesson and runs of the chip, all static, and every entry point
    // that changes state shares one reentrancy guard.

    function _pause(uint256 circuitId, Submission storage s, Cursor memory c, bool mustFinish)
        private
        returns (Status)
    {
        if (mustFinish || !c.progressed) revert NotEnoughGas();
        s.testsDone = c.test;
        s.beatsDone = c.beat;
        s.carry = c.state;
        // forge-lint: disable-next-line(reentrancy-events)
        emit GradingPaused(circuitId, c.test, c.beat);
        return Status.Running;
    }

    function _fail(uint256 circuitId, Submission storage s, uint32 test, uint32 run, uint32 beat)
        private
        returns (Status)
    {
        s.status = Status.Failed;
        s.testsDone = test + 1;
        s.beatsDone = 0;
        delete s.carry;
        // forge-lint: disable-next-line(reentrancy-events)
        emit Graded(circuitId, s.learner, s.lessonId, Status.Failed, test + 1, run, beat);
        return Status.Failed;
    }

    function _pass(uint256 circuitId, Submission storage s) private returns (Status) {
        address learner = s.learner;
        uint256 lessonId = s.lessonId;
        uint32 gates = s.gates;
        s.status = Status.Passed;
        s.testsDone = s.testsTotal;
        s.beatsDone = 0;
        delete s.carry;

        // A record moves only to the first chip of its design in this lesson: for fewer gates, or for
        // as many and an earlier submission, so a sampled lesson's holder never depends on which
        // chip happened to be graded first.
        if (sameDesignAs[circuitId] == 0) {
            Record storage record = _records[lessonId];
            uint256 holding = record.circuitId;
            if (holding == 0 || gates < record.gates || (gates == record.gates && circuitId < holding)) {
                record.circuitId = circuitId;
                record.holder = learner;
                record.gates = gates;
                // forge-lint: disable-next-line(reentrancy-events)
                emit RecordSet(lessonId, circuitId, learner, gates);
            }
        }
        // forge-lint: disable-next-line(reentrancy-events)
        emit Graded(circuitId, learner, lessonId, Status.Passed, s.testsTotal, 0, 0);

        if (passOf[learner][lessonId] == 0) {
            passOf[learner][lessonId] = circuitId;
            _passed[learner].push(lessonId);
            // The token's id is in the Credential's own event and its tokenOf lookup.
            // forge-lint: disable-next-line(unused-return)
            credential.issue(learner, lessonId, circuitId);
        }
        return Status.Passed;
    }
}
