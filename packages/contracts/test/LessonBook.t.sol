// Not covered here: whether a lesson's expected outputs are the intended ones (no contract can know; test/Course.fork.t.sol checks the 16 real lessons against their reference chips), and what the Fab and Grader do with a lesson.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {LessonBook} from "../src/LessonBook.sol";

contract LessonBookTest is Test {
    LessonBook internal book;
    address internal operator = makeAddr("operator");
    address internal stranger = makeAddr("stranger");

    event LessonAdded(uint256 indexed lessonId, string name, uint32 nIn, uint32 nOut, uint32 runs);
    event LessonRetired(uint256 indexed lessonId);

    function setUp() public {
        book = new LessonBook(operator);
    }

    /// A two-input, one-output lesson that checks all four rows.
    function _and() internal pure returns (LessonBook.Lesson memory l, bytes memory tests) {
        l = LessonBook.Lesson({
            nIn: 2,
            nOut: 1,
            stateful: false,
            runs: 4,
            tests: 0,
            fixedTests: 0,
            beats: 1,
            maxParts: 8,
            maxGates: 8,
            maxStateBits: 0,
            maxReuses: 0,
            maxNetlistBytes: 56,
            gasPerBeat: 132_000,
            retired: false
        });
        tests = hex"0000010002000301";
    }

    function _add(LessonBook.Lesson memory l, bytes memory tests) internal returns (uint256) {
        vm.prank(operator);
        return book.addLesson("AND gate", l, tests, new uint256[](0));
    }

    function _expectRefused(LessonBook.Lesson memory l, bytes memory tests, bytes4 reason) internal {
        vm.prank(operator);
        vm.expectRevert(reason);
        book.addLesson("AND gate", l, tests, new uint256[](0));
    }

    function test_AddLesson_StoresTheLessonAndNumbersFromOne() public {
        (LessonBook.Lesson memory l, bytes memory tests) = _and();
        vm.expectEmit(address(book));
        emit LessonAdded(1, "AND gate", 2, 1, 4);
        uint256 id = _add(l, tests);

        assertEq(id, 1, "first lesson is number 1");
        assertEq(book.lessonCount(), 1, "count");
        assertEq(keccak256(abi.encode(book.lesson(1))), keccak256(abi.encode(l)), "lesson stored as given");
        assertEq(book.rowsOf(1), tests, "tests stored as given");
        assertEq(book.nameOf(1), "AND gate", "name");
        assertEq(book.requiredLessons(1).length, 0, "requires nothing");
        assertEq(_add(l, tests), 2, "second lesson is number 2");
    }

    function test_AddLesson_OperatorOnly() public {
        (LessonBook.Lesson memory l, bytes memory tests) = _and();
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        book.addLesson("AND gate", l, tests, new uint256[](0));
    }

    function test_AddLesson_RefusesNamesOutsideTheSafeCharacters() public {
        (LessonBook.Lesson memory l, bytes memory tests) = _and();
        string[7] memory bad = [
            "",
            "a name that runs past thirty-two c",
            'quote"mark',
            "angle<bracket",
            "back\\slash",
            "new\nline",
            unicode"சில்லு"
        ];
        for (uint256 i = 0; i < bad.length; ++i) {
            vm.prank(operator);
            vm.expectRevert(LessonBook.BadName.selector);
            book.addLesson(bad[i], l, tests, new uint256[](0));
        }
        vm.prank(operator);
        book.addLesson("Sillu-4 computer 0123456789 AZaz", l, tests, new uint256[](0));
    }

    /// The name is printed into token metadata as it stands, so every byte outside letters, digits,
    /// space and hyphen must be refused wherever it sits.
    function testFuzz_AddLesson_NameHoldsOnlySafeCharacters(bytes1 c, uint8 position) public {
        (LessonBook.Lesson memory l, bytes memory tests) = _and();
        bytes memory name = bytes("Lesson name");
        name[position % name.length] = c;
        bool safe = (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5A) || (c >= 0x61 && c <= 0x7A) || c == 0x20
            || c == 0x2D;
        vm.prank(operator);
        if (!safe) vm.expectRevert(LessonBook.BadName.selector);
        book.addLesson(string(name), l, tests, new uint256[](0));
    }

    function test_AddLesson_RefusesBadPins() public {
        (LessonBook.Lesson memory l, bytes memory tests) = _and();
        l.nOut = 0;
        _expectRefused(l, tests, LessonBook.BadPins.selector);
        l.nOut = 65;
        _expectRefused(l, tests, LessonBook.BadPins.selector);
        l.nOut = 1;
        l.nIn = 65;
        _expectRefused(l, tests, LessonBook.BadPins.selector);
    }

    function test_AddLesson_RefusesTestDataThatIsNotAWholeNumberOfRuns() public {
        (LessonBook.Lesson memory l, bytes memory tests) = _and();
        _expectRefused(l, "", LessonBook.BadRuns.selector);
        _expectRefused(l, hex"00000100020003", LessonBook.BadRuns.selector);
        _expectRefused(l, new bytes(8194), LessonBook.BadRuns.selector);

        l.runs = 3;
        _expectRefused(l, tests, LessonBook.BadRuns.selector);
        l.runs = 4;

        l.beats = 0;
        _expectRefused(l, tests, LessonBook.BadRuns.selector);
        l.beats = 2;
        l.runs = 2;
        _expectRefused(l, tests, LessonBook.BadRuns.selector);
        l.stateful = true;
        l.maxStateBits = 1;
        _add(l, tests);
    }

    function test_AddLesson_RefusesInconsistentTestCounts() public {
        (LessonBook.Lesson memory l, bytes memory tests) = _and();
        l.fixedTests = 1;
        _expectRefused(l, tests, LessonBook.BadTests.selector);

        l.tests = 4;
        _expectRefused(l, tests, LessonBook.BadTests.selector);
        l.tests = 2;
        l.fixedTests = 2;
        _expectRefused(l, tests, LessonBook.BadTests.selector);
        l.fixedTests = 1;
        _add(l, tests);

        l.retired = true;
        _expectRefused(l, tests, LessonBook.BadTests.selector);
    }

    function test_AddLesson_RefusesALessonTooHeavyToGradeInItsTapeOut() public {
        (LessonBook.Lesson memory l,) = _and();
        l.gasPerBeat = 5_000_000;
        l.runs = 4;
        _expectRefused(l, new bytes(8), LessonBook.BadTests.selector);

        // The same lesson is fine once it samples, because sampled grading can be split.
        l.tests = 2;
        l.fixedTests = 1;
        _add(l, new bytes(8));
    }

    function test_AddLesson_RefusesMoreBeatsThanOneGradingMayRun() public {
        (LessonBook.Lesson memory l,) = _and();
        l.stateful = true;
        l.maxStateBits = 1;
        l.beats = 1024;
        l.runs = 4;
        l.tests = 3;
        l.fixedTests = 1;
        _add(l, new bytes(2 * 1024 * 4));

        l.beats = 2048;
        l.runs = 2;
        l.tests = 1;
        l.fixedTests = 0;
        _add(l, new bytes(2 * 2048 * 2));

        l.nIn = 0;
        l.beats = 2049;
        l.runs = 3;
        l.tests = 2;
        l.fixedTests = 1;
        _expectRefused(l, new bytes(2049 * 3), LessonBook.BadTests.selector);
    }

    function test_AddLesson_RefusesBadLimitsAndGas() public {
        (LessonBook.Lesson memory l, bytes memory tests) = _and();
        l.maxGates = 0;
        l.maxParts = 0;
        _expectRefused(l, tests, LessonBook.BadLimits.selector);
        l.maxGates = 8;
        l.maxParts = 9;
        _expectRefused(l, tests, LessonBook.BadLimits.selector);
        l.maxParts = 8;
        l.maxNetlistBytes = 0;
        _expectRefused(l, tests, LessonBook.BadLimits.selector);
        l.maxNetlistBytes = 56;

        l.gasPerBeat = 29_999;
        _expectRefused(l, tests, LessonBook.BadGasPerBeat.selector);
        l.gasPerBeat = 5_000_001;
        _expectRefused(l, tests, LessonBook.BadGasPerBeat.selector);
    }

    /// A lesson without memory allows none; a lesson with memory allows 1 to maxGates bits.
    function test_AddLesson_MemoryLimitFitsTheLesson() public {
        (LessonBook.Lesson memory l, bytes memory tests) = _and();
        l.maxStateBits = 1;
        _expectRefused(l, tests, LessonBook.BadLimits.selector);
        l.maxStateBits = 0;
        assertEq(book.lesson(_add(l, tests)).maxStateBits, 0, "no memory, no bits");

        l.stateful = true;
        _expectRefused(l, tests, LessonBook.BadLimits.selector);
        l.maxStateBits = l.maxGates + 1;
        _expectRefused(l, tests, LessonBook.BadLimits.selector);
        l.maxStateBits = 1;
        assertEq(book.lesson(_add(l, tests)).maxStateBits, 1, "one bit");
        l.maxStateBits = l.maxGates;
        assertEq(book.lesson(_add(l, tests)).maxStateBits, l.maxGates, "as many bits as gates");
    }

    function test_AddLesson_RequiredLessonsMustExistAndRise() public {
        (LessonBook.Lesson memory l, bytes memory tests) = _and();
        _add(l, tests);
        _add(l, tests);

        uint256[] memory required = new uint256[](2);
        required[0] = 1;
        required[1] = 2;
        vm.prank(operator);
        uint256 id = book.addLesson("Third", l, tests, required);
        assertEq(book.requiredLessons(id), required, "stored");

        uint256[2][5] memory bad = [[uint256(0), 1], [uint256(2), 1], [uint256(1), 1], [uint256(1), 4], [uint256(4), 5]];
        for (uint256 i = 0; i < bad.length; ++i) {
            required[0] = bad[i][0];
            required[1] = bad[i][1];
            vm.prank(operator);
            vm.expectRevert(LessonBook.BadRequiredLessons.selector);
            book.addLesson("Fourth", l, tests, required);
        }
    }

    function test_AddLesson_RefusesMoreRequiredLessonsThanTheCap() public {
        (LessonBook.Lesson memory l, bytes memory tests) = _and();
        for (uint256 i = 0; i < 9; ++i) {
            _add(l, tests);
        }
        uint256[] memory required = new uint256[](9);
        for (uint256 i = 0; i < 9; ++i) {
            required[i] = i + 1;
        }
        vm.prank(operator);
        vm.expectRevert(LessonBook.BadRequiredLessons.selector);
        book.addLesson("Tenth", l, tests, required);
    }

    /// Invariant G13: retiring flips one flag and changes nothing else about a lesson.
    function test_Retire_ChangesOnlyTheRetiredFlag() public {
        (LessonBook.Lesson memory l, bytes memory tests) = _and();
        _add(l, tests);

        vm.expectEmit(address(book));
        emit LessonRetired(1);
        vm.prank(operator);
        book.retire(1);

        l.retired = true;
        assertEq(keccak256(abi.encode(book.lesson(1))), keccak256(abi.encode(l)), "only the flag moved");
        assertEq(book.rowsOf(1), tests, "tests untouched");
        assertEq(book.nameOf(1), "AND gate", "name untouched");
    }

    function test_Retire_OperatorOnlyOnceAndOnlyForARealLesson() public {
        (LessonBook.Lesson memory l, bytes memory tests) = _and();
        _add(l, tests);

        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        book.retire(1);

        vm.startPrank(operator);
        vm.expectRevert(abi.encodeWithSelector(LessonBook.UnknownLesson.selector, 2));
        book.retire(2);
        book.retire(1);
        vm.expectRevert(abi.encodeWithSelector(LessonBook.AlreadyRetired.selector, 1));
        book.retire(1);
        vm.stopPrank();
    }

    function test_Reads_RevertForALessonThatDoesNotExist() public {
        uint256[2] memory ids = [uint256(0), 1];
        for (uint256 i = 0; i < 2; ++i) {
            bytes memory reason = abi.encodeWithSelector(LessonBook.UnknownLesson.selector, ids[i]);
            vm.expectRevert(reason);
            book.lesson(ids[i]);
            vm.expectRevert(reason);
            book.nameOf(ids[i]);
            vm.expectRevert(reason);
            book.rowsOf(ids[i]);
            vm.expectRevert(reason);
            book.requiredLessons(ids[i]);
            vm.expectRevert(reason);
            book.expected(ids[i], 0, 0);
        }
    }

    function test_Expected_ReturnsOneRowAndRefusesBeyondTheTable() public {
        // 12 inputs and 5 outputs, two runs of three beats: rows of 2 + 1 bytes.
        (LessonBook.Lesson memory l,) = _and();
        l.nIn = 12;
        l.nOut = 5;
        l.stateful = true;
        l.maxStateBits = 1;
        l.beats = 3;
        l.runs = 2;
        bytes memory tests = hex"aa0b01bb0c02cc0d03dd0e04ee0f05ff0006";
        _add(l, tests);

        (bytes memory inputs, bytes memory outputs) = book.expected(1, 0, 0);
        assertEq(inputs, hex"aa0b", "first row, inputs");
        assertEq(outputs, hex"01", "first row, outputs");
        (inputs, outputs) = book.expected(1, 1, 2);
        assertEq(inputs, hex"ff00", "last row, inputs");
        assertEq(outputs, hex"06", "last row, outputs");

        vm.expectRevert(abi.encodeWithSelector(LessonBook.NoSuchTest.selector, 2, 0));
        book.expected(1, 2, 0);
        vm.expectRevert(abi.encodeWithSelector(LessonBook.NoSuchTest.selector, 0, 3));
        book.expected(1, 0, 3);
    }

    /// Whatever table is stored, every row read back is the row that went in.
    function testFuzz_Expected_RoundTripsEveryRow(uint8 nIn, uint8 nOut, uint8 runs, bytes32 seed) public {
        nIn = uint8(bound(nIn, 0, 64));
        nOut = uint8(bound(nOut, 1, 64));
        runs = uint8(bound(runs, 1, 40));
        uint256 inBytes = (uint256(nIn) + 7) / 8;
        uint256 outBytes = (uint256(nOut) + 7) / 8;

        bytes memory tests = new bytes((inBytes + outBytes) * runs);
        for (uint256 i = 0; i < tests.length; ++i) {
            tests[i] = keccak256(abi.encode(seed, i))[0];
        }
        (LessonBook.Lesson memory l,) = _and();
        l.nIn = nIn;
        l.nOut = nOut;
        l.runs = runs;
        _add(l, tests);

        for (uint256 run = 0; run < runs; ++run) {
            (bytes memory inputs, bytes memory outputs) = book.expected(1, run, 0);
            assertEq(inputs.length, inBytes, "input bytes");
            assertEq(outputs.length, outBytes, "output bytes");
            uint256 offset = run * (inBytes + outBytes);
            for (uint256 i = 0; i < inBytes; ++i) {
                assertEq(inputs[i], tests[offset + i], "input byte");
            }
            for (uint256 i = 0; i < outBytes; ++i) {
                assertEq(outputs[i], tests[offset + inBytes + i], "output byte");
            }
        }
    }

    /// A book with no operator could never add or retire a lesson again.
    function test_RenounceOwnership_IsDisabled() public {
        vm.prank(operator);
        vm.expectRevert(LessonBook.RenounceDisabled.selector);
        book.renounceOwnership();
        assertEq(book.owner(), operator, "the operator stays");
    }

    function test_Operator_ChangesHandsInTwoSteps() public {
        address next = makeAddr("next operator");
        vm.prank(operator);
        book.transferOwnership(next);
        assertEq(book.owner(), operator, "still the old operator until accepted");

        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        book.acceptOwnership();

        vm.prank(next);
        book.acceptOwnership();
        assertEq(book.owner(), next, "accepted");
    }
}
