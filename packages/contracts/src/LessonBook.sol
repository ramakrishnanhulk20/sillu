// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/// @title LessonBook
/// @notice The list of Sillu lessons. Each lesson fixes a chip's pins, the limits a design must stay
///         within, and the tests it must pass, all stored on chain.
/// @dev A lesson can be added and retired, never edited (invariant G13). Nothing in a lesson is an
///      address anyone calls: the tests are plain bytes, read and compared.
///
///      Test data is a table of rows. A row is the input bits, packed least significant bit first
///      into ceil(nIn / 8) bytes, followed by the expected output bits packed the same way into
///      ceil(nOut / 8) bytes. A run is `beats` rows in order: a chip without memory has one-beat
///      runs, a chip with memory is stepped through a run from an all-zero start.
contract LessonBook is Ownable2Step {
    /// @notice One lesson.
    /// @param nIn Input pins.
    /// @param nOut Output pins.
    /// @param stateful False: the chip must hold no memory and each run is one row. True: the chip
    ///        is stepped through each run, carrying its memory from beat to beat.
    /// @param runs How many runs the test data holds.
    /// @param tests Runs checked per grading. Zero means every run, checked in order inside the
    ///        tape-out transaction. Otherwise the first `fixedTests` runs and then runs picked by a
    ///        block hash from the rest.
    /// @param fixedTests How many of `tests` are the lesson's chosen cases, always checked first.
    /// @param beats Rows per run.
    /// @param maxParts Most NAND plus LATCH parts the chip itself may burn.
    /// @param maxGates Most gates, counted through reuse. A memory bit is a gate, so this also
    ///        bounds memory.
    /// @param maxStateBits Most memory bits the chip may hold, counted through reuse. Zero for a
    ///        lesson without memory; 1 to maxGates for one with it. Every level of reuse copies the
    ///        memory below it bit by bit on each beat, so this, not the gate limit, is what bounds
    ///        that cost.
    /// @param maxReuses Most reused chips inside, counted at every level.
    /// @param maxNetlistBytes Longest netlist accepted.
    /// @param gasPerBeat Gas the chip is given for one beat, the same whoever calls. Set above what
    ///        any chip within the limits can use, so it never decides a result for an honest design.
    /// @param retired Set by retire. A retired lesson takes no new chips.
    struct Lesson {
        uint32 nIn;
        uint32 nOut;
        bool stateful;
        uint32 runs;
        uint32 tests;
        uint32 fixedTests;
        uint32 beats;
        uint32 maxParts;
        uint32 maxGates;
        uint32 maxStateBits;
        uint32 maxReuses;
        uint32 maxNetlistBytes;
        uint32 gasPerBeat;
        bool retired;
    }

    /// @notice Most pins of either kind, so a row's inputs and outputs each fit in 8 bytes.
    uint256 public constant MAX_PINS = 64;
    /// @notice Longest test table. The Grader loads the whole table once per grading call, about
    ///         2,100 gas per 32 bytes, so this caps that at roughly 540,000 gas.
    uint256 public constant MAX_TEST_BYTES = 8192;
    /// @notice Most lessons one lesson may require.
    uint256 public constant MAX_REQUIRED = 8;
    /// @notice Most beats one grading may run, so a grading is a bounded piece of work.
    uint256 public constant MAX_BEATS_PER_GRADING = 4096;
    /// @notice The most that the allowances of every beat of a lesson graded inside its tape-out
    ///         may add up to. A whole tape-out at full allowance can run about 2.5M above this. X
    ///         Layer enforced no per-transaction gas cap when measured on 12 Nov 2026; should it
    ///         adopt EIP-7825's 16.7M, a lesson near this bound would be retired and added again
    ///         with shorter runs. A tape-out that runs out of gas reverts and spends nothing.
    uint256 public constant MAX_INLINE_GAS = 15_000_000;
    /// @notice The least gas a lesson may allow a chip per beat.
    uint256 public constant MIN_GAS_PER_BEAT = 30_000;
    /// @notice The most gas a lesson may allow a chip per beat, so one beat always fits a transaction.
    uint256 public constant MAX_GAS_PER_BEAT = 5_000_000;
    /// @notice Longest lesson name.
    uint256 public constant MAX_NAME_BYTES = 32;

    /// @notice How many lessons exist. Lesson ids run from 1 to this number.
    uint256 public lessonCount;

    mapping(uint256 lessonId => Lesson) private _lessons;
    mapping(uint256 lessonId => bytes) private _tests;
    mapping(uint256 lessonId => uint256[]) private _required;
    mapping(uint256 lessonId => string) private _names;

    /// @notice Emitted when a lesson is added.
    /// @param lessonId The new lesson's id.
    /// @param name The lesson's name.
    /// @param nIn Input pins.
    /// @param nOut Output pins.
    /// @param runs Runs in its test data.
    event LessonAdded(uint256 indexed lessonId, string name, uint32 nIn, uint32 nOut, uint32 runs);

    /// @notice Emitted when a lesson is retired.
    /// @param lessonId The retired lesson.
    event LessonRetired(uint256 indexed lessonId);

    error UnknownLesson(uint256 lessonId);
    error BadName();
    error BadPins();
    error BadRuns();
    error BadTests();
    error BadLimits();
    error BadGasPerBeat();
    error BadRequiredLessons();
    error AlreadyRetired(uint256 lessonId);
    error NoSuchTest(uint256 run, uint256 beat);
    error RenounceDisabled();

    /// @notice Starts an empty book.
    /// @param operator The address allowed to add and retire lessons.
    constructor(address operator) Ownable(operator) {}

    /// @notice Adds a lesson. It can never be edited afterwards.
    /// @dev Operator only. Reverts unless the name uses only letters, digits, spaces and hyphens
    ///      (it is printed into token metadata as it stands); the pin counts are within MAX_PINS
    ///      with at least one output; the tests are a whole number of runs equal to `spec.runs`;
    ///      the test counts are consistent; the memory limit is zero without memory and 1 to maxGates
    ///      with it; and every required lesson exists.
    ///      The contract cannot know that the expected outputs are the intended ones. That is the
    ///      operator's duty, checked by passing a reference chip through the real Grader.
    /// @param name The lesson's name, 1 to 32 characters.
    /// @param spec The lesson. `retired` must be false.
    /// @param tests The table of rows described on the contract.
    /// @param required Lessons a maker must have passed first, in strictly rising order.
    /// @return lessonId The new lesson's id.
    function addLesson(string calldata name, Lesson calldata spec, bytes calldata tests, uint256[] calldata required)
        external
        onlyOwner
        returns (uint256 lessonId)
    {
        _checkName(name);
        _checkShape(spec, tests.length);

        lessonId = lessonCount + 1;
        if (required.length > MAX_REQUIRED) revert BadRequiredLessons();
        uint256 previous = 0;
        for (uint256 i = 0; i < required.length; ++i) {
            uint256 r = required[i];
            if (r <= previous || r >= lessonId) revert BadRequiredLessons();
            previous = r;
        }

        lessonCount = lessonId;
        _lessons[lessonId] = spec;
        _tests[lessonId] = tests;
        _required[lessonId] = required;
        _names[lessonId] = name;
        emit LessonAdded(lessonId, name, spec.nIn, spec.nOut, spec.runs);
    }

    /// @notice Retires a lesson: no new chip can be made for it. Chips already made, their results
    ///         and their credentials are untouched.
    /// @dev Operator only. Reverts if the lesson does not exist or is already retired.
    /// @param lessonId The lesson to retire.
    function retire(uint256 lessonId) external onlyOwner {
        Lesson storage spec = _lesson(lessonId);
        if (spec.retired) revert AlreadyRetired(lessonId);
        spec.retired = true;
        emit LessonRetired(lessonId);
    }

    /// @notice Disabled: with no operator no lesson could ever be added or retired again.
    function renounceOwnership() public pure override {
        revert RenounceDisabled();
    }

    /// @notice Whether a lesson id names a lesson.
    /// @param lessonId The id to check.
    /// @return True for ids from 1 to lessonCount.
    function lessonExists(uint256 lessonId) public view returns (bool) {
        return lessonId != 0 && lessonId <= lessonCount;
    }

    /// @notice A lesson's pins, limits and test counts.
    /// @dev Reverts with UnknownLesson for an id that does not exist.
    /// @param lessonId The lesson to read.
    /// @return The lesson.
    function lesson(uint256 lessonId) external view returns (Lesson memory) {
        return _lesson(lessonId);
    }

    /// @notice A lesson's name.
    /// @param lessonId The lesson to read.
    /// @return The name, made only of letters, digits, spaces and hyphens.
    function nameOf(uint256 lessonId) external view returns (string memory) {
        _lesson(lessonId);
        return _names[lessonId];
    }

    /// @notice The lessons a maker must have passed before a chip for this one is accepted.
    /// @param lessonId The lesson to read.
    /// @return The required lesson ids, in rising order.
    function requiredLessons(uint256 lessonId) external view returns (uint256[] memory) {
        _lesson(lessonId);
        return _required[lessonId];
    }

    /// @notice A lesson's whole test table.
    /// @param lessonId The lesson to read.
    /// @return The rows, as described on the contract.
    function rowsOf(uint256 lessonId) external view returns (bytes memory) {
        _lesson(lessonId);
        return _tests[lessonId];
    }

    /// @notice One row of a lesson's tests: what goes in and what must come out.
    /// @dev Reverts with NoSuchTest when the run or beat is out of range.
    /// @param lessonId The lesson to read.
    /// @param run The run, from 0.
    /// @param beat The beat inside the run, from 0.
    /// @return inputs The input bits, least significant bit first.
    /// @return outputs The expected output bits, least significant bit first.
    function expected(uint256 lessonId, uint256 run, uint256 beat)
        external
        view
        returns (bytes memory inputs, bytes memory outputs)
    {
        Lesson storage spec = _lesson(lessonId);
        if (run >= spec.runs || beat >= spec.beats) revert NoSuchTest(run, beat);
        uint256 inBytes = (uint256(spec.nIn) + 7) / 8;
        uint256 outBytes = (uint256(spec.nOut) + 7) / 8;
        uint256 offset = (run * spec.beats + beat) * (inBytes + outBytes);
        bytes storage table = _tests[lessonId];
        inputs = new bytes(inBytes);
        outputs = new bytes(outBytes);
        for (uint256 i = 0; i < inBytes; ++i) {
            inputs[i] = table[offset + i];
        }
        for (uint256 i = 0; i < outBytes; ++i) {
            outputs[i] = table[offset + inBytes + i];
        }
    }

    function _lesson(uint256 lessonId) private view returns (Lesson storage spec) {
        if (!lessonExists(lessonId)) revert UnknownLesson(lessonId);
        spec = _lessons[lessonId];
    }

    function _checkShape(Lesson calldata spec, uint256 testBytes) private pure {
        if (spec.retired) revert BadTests();
        if (spec.nOut == 0 || spec.nOut > MAX_PINS || spec.nIn > MAX_PINS) revert BadPins();
        if (spec.beats == 0 || (!spec.stateful && spec.beats != 1)) revert BadRuns();

        uint256 runBytes = ((uint256(spec.nIn) + 7) / 8 + (uint256(spec.nOut) + 7) / 8) * spec.beats;
        if (testBytes == 0 || testBytes > MAX_TEST_BYTES) revert BadRuns();
        if (testBytes % runBytes != 0 || testBytes / runBytes != spec.runs) revert BadRuns();

        if (spec.gasPerBeat < MIN_GAS_PER_BEAT || spec.gasPerBeat > MAX_GAS_PER_BEAT) revert BadGasPerBeat();
        if (spec.tests == 0) {
            if (spec.fixedTests != 0) revert BadTests();
            if (uint256(spec.runs) * spec.beats * spec.gasPerBeat > MAX_INLINE_GAS) revert BadTests();
        } else {
            // A sampled lesson checks fewer runs than it stores and picks at least one by block hash.
            if (spec.tests >= spec.runs || spec.fixedTests >= spec.tests) revert BadTests();
            if (uint256(spec.tests) * spec.beats > MAX_BEATS_PER_GRADING) revert BadTests();
        }

        if (spec.maxGates == 0 || spec.maxParts > spec.maxGates || spec.maxNetlistBytes == 0) revert BadLimits();
        if (spec.stateful ? spec.maxStateBits == 0 || spec.maxStateBits > spec.maxGates : spec.maxStateBits != 0) {
            revert BadLimits();
        }
    }

    function _checkName(string calldata name) private pure {
        bytes calldata b = bytes(name);
        if (b.length == 0 || b.length > MAX_NAME_BYTES) revert BadName();
        for (uint256 i = 0; i < b.length; ++i) {
            bytes1 c = b[i];
            bool ok = (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5A) || (c >= 0x61 && c <= 0x7A) || c == 0x20
                || c == 0x2D;
            if (!ok) revert BadName();
        }
    }
}
