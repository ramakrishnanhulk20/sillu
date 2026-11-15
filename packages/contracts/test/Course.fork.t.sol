// Not covered here: lessons other than the 16 in script/course/Course.sol, a learner's own design (only the reference designs and padded copies of them run here), the free path, and X Layer's L1 data fee. Gas figures are from a fork, with the first run of each chip paying for cold storage as it would on chain.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Vm, console} from "forge-std/Test.sol";
import {CourseFixture} from "./CourseFixture.sol";
import {Course} from "../script/course/Course.sol";
import {Netlist} from "../script/course/Netlist.sol";
import {Chips} from "../script/course/Chips.sol";
import {LessonBook} from "../src/LessonBook.sol";
import {Grader} from "../src/Grader.sol";
import {ICircuits} from "../src/interfaces/ITapeOut.sol";

/// Invariant L1: every lesson goes live only with a reference chip that passes it under the real
/// Grader. This is the public check that it does, for all 16 lessons, through the real Fab.
contract CourseForkTest is CourseFixture {
    using Netlist for Netlist.Chip;

    address internal learner = makeAddr("learner");

    function setUp() public {
        _setUpCourse();
        _addLessons(Course.LESSONS);
    }

    function test_L1_EveryReferenceChipPassesItsOwnLesson() public {
        uint256[17] memory ids = _passCourse(learner, Course.LESSONS);

        Grader.Pass[] memory passes = grader.passesOf(learner);
        assertEq(passes.length, Course.LESSONS, "one pass per lesson");
        for (uint256 k = 1; k <= Course.LESSONS; ++k) {
            assertEq(grader.passOf(learner, k), ids[k], "pass recorded against the chip");
            assertEq(grader.passedBy(ids[k]), learner, "chip passed for its maker");
            assertEq(credential.ownerOf(credential.tokenOf(learner, k)), learner, "credential issued");
            assertEq(circuits.ownerOf(ids[k]), learner, "chip is in the learner's wallet");
            assertEq(passes[k - 1].lessonId, k, "passes listed in order");
            assertEq(passes[k - 1].circuitId, ids[k], "pass names the chip");
            assertEq(grader.recordOf(k).circuitId, ids[k], "first pass holds the record");
        }
        assertEq(credential.balanceOf(learner), Course.LESSONS, "16 credentials");
    }

    /// The table every stateless lesson stores is the model's answer for that input, so a chip that
    /// passes computes the model on every row checked.
    function test_TruthTables_HoldEveryInputOnce() public view {
        uint256[10] memory lessons = [
            Course.NOT,
            Course.AND,
            Course.OR,
            Course.XOR,
            Course.MUX,
            Course.HALF_ADDER,
            Course.FULL_ADDER,
            Course.INCREMENTER,
            Course.ZERO_DETECTOR,
            Course.DECODER
        ];
        for (uint256 i = 0; i < lessons.length; ++i) {
            LessonBook.Lesson memory l = book.lesson(lessons[i]);
            assertEq(l.runs, 1 << l.nIn, "one row per input");
            assertEq(l.tests, 0, "every row is checked");
            for (uint256 v = 0; v < l.runs; ++v) {
                (bytes memory inputs, bytes memory outputs) = book.expected(lessons[i], v, 0);
                assertEq(uint8(inputs[0]), v, "rows in input order");
                assertEq(uint8(outputs[0]), Course.model(lessons[i], v), "row holds the model's answer");
            }
        }
    }

    /// The two sampled truth tables hold every valid input exactly once, chosen cases first.
    function test_SampledTables_HoldEveryValidInputOnce() public view {
        bytes memory adder = book.rowsOf(Course.ADDER4);
        assertEq(adder.length, 3 * 512, "adder rows");
        bool[] memory seen = new bool[](512);
        for (uint256 row = 0; row < 512; ++row) {
            uint256 v = uint8(adder[3 * row]) | (uint256(uint8(adder[3 * row + 1])) << 8);
            assertFalse(seen[v], "an adder input appears twice");
            seen[v] = true;
            assertEq(uint8(adder[3 * row + 2]), (v & 15) + ((v >> 4) & 15) + (v >> 8), "adder row is the sum");
        }

        bytes memory alu = book.rowsOf(Course.ALU);
        assertEq(alu.length, 3 * 2048, "ALU rows");
        seen = new bool[](4096);
        for (uint256 row = 0; row < 2048; ++row) {
            uint256 v = uint8(alu[3 * row]) | (uint256(uint8(alu[3 * row + 1])) << 8);
            uint256 lines = (v >> 8) & 7;
            assertTrue(lines == 0 || lines == 1 || lines == 2 || lines == 4, "more than one control line set");
            assertFalse(seen[v], "an ALU input appears twice");
            seen[v] = true;
        }
    }

    /// Every opcode of Sillu-4 is exercised by the two programs that are always run, and each
    /// conditional jump is both taken and skipped. A jump counts as taken only when the program
    /// counter went to the operand and not to the next instruction, and skipped only the other way
    /// round, so a jump to the next instruction proves neither.
    function test_ChosenPrograms_UseEveryOpcodeAndBothJumpOutcomes() public pure {
        uint256[8] memory seen;
        bool[2] memory taken;
        bool[2] memory skipped;
        for (uint256 p = 0; p < 2; ++p) {
            uint256[16] memory rom = Course.program(p);
            uint256 pc;
            uint256 acc;
            uint256 flag;
            for (uint256 beat = 0; beat < 16; ++beat) {
                uint256 ins = rom[pc];
                uint256 op = ins & 7;
                seen[op]++;
                uint256 next = (pc + 1) & 15;
                (pc, acc, flag) = Course.cpuModel(pc, acc, flag, ins);
                if (op == 5 || op == 6) {
                    bool toOperand = pc == ins >> 3;
                    bool toNext = pc == next;
                    if (toOperand && !toNext) taken[op - 5] = true;
                    if (toNext && !toOperand) skipped[op - 5] = true;
                }
            }
        }
        for (uint256 op = 0; op < 8; ++op) {
            assertGt(seen[op], 0, "an opcode is never run by the chosen programs");
        }
        assertTrue(taken[0], "JZ is never taken");
        assertTrue(skipped[0], "JZ is never skipped");
        assertTrue(taken[1], "JC is never taken");
        assertTrue(skipped[1], "JC is never skipped");
    }

    /// Invariant G4 needs every lesson's gas allowance to sit above what any chip within the
    /// lesson's limits can use, so the allowance never decides an honest result. Checked here on
    /// the reference chips (first run in a transaction, the dearest) and on chips padded to their
    /// lesson's limits.
    function test_Allowance_CoversTheReferenceChipsWithRoomToSpare() public {
        uint256[17] memory ids = _passCourse(learner, Course.LESSONS);
        console.log("");
        console.log("  lesson               | gates | reuses | first run gas | allowance | share used");
        for (uint256 k = 1; k <= Course.LESSONS; ++k) {
            LessonBook.Lesson memory l = book.lesson(k);
            Grader.Chip memory c = grader.chip(ids[k]);
            uint256 used = _coldRunGas(ids[k], l);
            console.log(
                string.concat(
                    "  ",
                    _padRight(Course.name(k), 20),
                    " | ",
                    _pad(vm.toString(uint256(c.gates)), 5),
                    " | ",
                    _pad(vm.toString(uint256(c.reuses)), 6),
                    " | ",
                    _pad(vm.toString(used), 13),
                    " | ",
                    _pad(vm.toString(uint256(l.gasPerBeat)), 9),
                    " | ",
                    vm.toString(used * 100 / l.gasPerBeat),
                    "%"
                )
            );
            assertLt(used * 2, l.gasPerBeat, "reference chip uses more than half its allowance");
        }
    }

    function test_Allowance_CoversAChipAtTheGateLimit() public {
        _passCourse(learner, Course.NOT);
        LessonBook.Lesson memory l = book.lesson(Course.AND);
        Netlist.Chip memory c = Netlist.start(2);
        for (uint256 i = 0; i < l.maxGates - 2; ++i) {
            c.nand(c.pin(0), c.pin(1));
        }
        c.and2(c.pin(0), c.pin(1));
        assertEq(c.nands, l.maxGates, "chip sits exactly at the gate limit");

        uint256 id = _pay(learner, Course.AND, c);
        assertEq(uint8(_status(id)), uint8(Grader.Status.Passed), "a correct chip at the limit passes");
        uint256 used = _coldRunGas(id, l);
        assertLt(used * 3, uint256(l.gasPerBeat) * 2, "a chip at the gate limit uses over two thirds of the allowance");
    }

    function test_Allowance_CoversAChipAtTheGateAndReuseLimits() public {
        uint256[17] memory ids = _passCourse(learner, Course.FULL_ADDER);
        LessonBook.Lesson memory l = book.lesson(Course.ADDER4);

        // Eight reused full adders, the lesson's limit, four of them idle, and idle gates up to the
        // gate limit: 8 x 9 inside the reused chips, 24 of its own.
        Netlist.Chip memory c = Netlist.start(9);
        uint24[] memory ins = new uint24[](3);
        ins[0] = c.pin(0);
        ins[1] = c.pin(1);
        ins[2] = c.pin(2);
        for (uint256 i = 0; i < 4; ++i) {
            c.ref(address(circuits), ids[Course.FULL_ADDER], ins, 2);
        }
        for (uint256 i = 0; i < 18; ++i) {
            c.nand(c.pin(0), c.pin(1));
        }
        uint24 carry = c.pin(8);
        uint24[3] memory sums;
        for (uint256 i = 0; i < 3; ++i) {
            ins = new uint24[](3);
            ins[0] = c.pin(i);
            ins[1] = c.pin(4 + i);
            ins[2] = carry;
            sums[i] = c.ref(address(circuits), ids[Course.FULL_ADDER], ins, 2);
            carry = sums[i] + 1;
        }
        uint24[3] memory flipped;
        for (uint256 i = 0; i < 3; ++i) {
            flipped[i] = c.inv(sums[i]);
        }
        for (uint256 i = 0; i < 3; ++i) {
            c.inv(flipped[i]);
        }
        ins = new uint24[](3);
        ins[0] = c.pin(3);
        ins[1] = c.pin(7);
        ins[2] = carry;
        c.ref(address(circuits), ids[Course.FULL_ADDER], ins, 2);

        uint256 id = _pay(learner, Course.ADDER4, c);
        Grader.Chip memory info = grader.chip(id);
        assertEq(info.gates, l.maxGates, "chip sits exactly at the gate limit");
        assertEq(info.reuses, l.maxReuses, "chip sits exactly at the reuse limit");
        assertEq(uint8(_gradeSampled(id)), uint8(Grader.Status.Passed), "a correct chip at both limits passes");

        uint256 used = _coldRunGas(id, l);
        assertLt(used * 3, uint256(l.gasPerBeat) * 2, "a chip at both limits uses over two thirds of the allowance");
    }

    function test_Allowance_CoversAChipFullOfMemoryBits() public {
        _passCourse(learner, Course.DECODER);
        LessonBook.Lesson memory l = book.lesson(Course.MEMORY_BIT);

        // The reference memory bit, six NAND and one LATCH, with idle LATCHes in front up to the
        // lesson's memory limit and idle gates up to its gate limit.
        Netlist.Chip memory c = Netlist.start(2);
        for (uint256 i = 0; i + 1 < l.maxStateBits; ++i) {
            (, uint256 idle) = c.latch();
            c.drive(idle, c.pin(0));
        }
        for (uint256 i = 0; i + l.maxStateBits + 6 < l.maxGates; ++i) {
            c.nand(c.pin(0), c.pin(1));
        }
        (uint24 q, uint256 pos) = c.latch();
        uint24 keep = c.nand(q, c.inv(c.pin(1)));
        uint24 take = c.nand(c.pin(0), c.pin(1));
        c.drive(pos, c.nand(keep, take));
        c.inv(c.inv(q));
        assertEq(c.latches, l.maxStateBits, "chip sits exactly at the memory limit");
        assertEq(c.nands + c.latches, l.maxGates, "chip sits exactly at the gate limit");

        uint256 id = _pay(learner, Course.MEMORY_BIT, c);
        assertEq(uint8(_status(id)), uint8(Grader.Status.Passed), "a correct chip full of memory passes");
        uint256 used = _coldRunGas(id, l);
        assertLt(used * 3, uint256(l.gasPerBeat) * 2, "a chip full of memory uses over two thirds of the allowance");
    }

    /// What grading costs, lesson by lesson, with the reference chips.
    function test_PrintGradingGas() public {
        console.log("");
        console.log("GRADING GAS. Reference chips, through the real Fab and Grader, on a fork of X Layer.");
        console.log("  tape-out = the learner's one transaction: parts, tape-out, hand-over, and grading when the lesson checks every run.");
        console.log("  grade = the later call for a lesson that samples its runs.");
        console.log("");
        console.log("  lesson               | tests x beats | tape-out gas | grade gas");
        uint256[17] memory ids;
        for (uint256 k = 1; k <= Course.LESSONS; ++k) {
            LessonBook.Lesson memory l = book.lesson(k);
            Netlist.Chip memory c = Course.referenceChip(k, address(circuits), ids);
            vm.deal(learner, PRICE);
            vm.prank(learner);
            uint256 g = gasleft();
            ids[k] = fab.tapeOut{value: PRICE}(k, c.nl, c.nIn, l.nOut);
            uint256 tapeGas = g - gasleft();

            uint256 gradeGas = 0;
            if (_status(ids[k]) == Grader.Status.Waiting) {
                _reachSeed(ids[k], SEED_HASH);
                g = gasleft();
                grader.grade(ids[k]);
                gradeGas = g - gasleft();
            }
            assertEq(uint8(_status(ids[k])), uint8(Grader.Status.Passed), "reference chip did not pass");
            console.log(
                string.concat(
                    "  ",
                    _padRight(Course.name(k), 20),
                    " | ",
                    _pad(
                        string.concat(
                            vm.toString(uint256(l.tests == 0 ? l.runs : l.tests)), " x ", vm.toString(uint256(l.beats))
                        ),
                        13
                    ),
                    " | ",
                    _pad(vm.toString(tapeGas), 12),
                    " | ",
                    gradeGas == 0 ? "in the tape-out" : vm.toString(gradeGas)
                )
            );
        }
    }

    /// What it costs to stand the course up: the four contracts, then the 16 lessons with their
    /// test tables and prices. Counted inside the calls; each real transaction adds its base cost
    /// and calldata.
    function test_PrintSetUpGas() public {
        uint256 g = gasleft();
        Deployed memory d = _deployCourse(address(this), circuits, payout, operator, FREE_TRIES);
        uint256 deployGas = g - gasleft();

        uint256 lessonGas;
        uint256 tableBytes;
        for (uint256 k = 1; k <= Course.LESSONS; ++k) {
            (LessonBook.Lesson memory l, bytes memory tests) = Course.lesson(k);
            string memory name = Course.name(k);
            uint256[] memory required = Course.requiredLessons(k);
            tableBytes += tests.length;
            vm.startPrank(operator);
            g = gasleft();
            d.book.addLesson(name, l, tests, required);
            d.fab.setPrice(k, PRICE);
            lessonGas += g - gasleft();
            vm.stopPrank();
        }
        console.log("");
        console.log("SET-UP GAS, on a fork of X Layer");
        console.log("  deploy LessonBook, Credential, Grader and Fab:", deployGas);
        console.log("  add 16 lessons and set their prices:", lessonGas);
        console.log("  bytes of test tables stored:", tableBytes);
        assertEq(d.book.lessonCount(), Course.LESSONS, "all lessons added");
        assertLt(deployGas + lessonGas, 40_000_000, "set-up costs far more than planned for");
    }

    /// One run of a chip as the first thing in a transaction, the dearest it can be.
    function _coldRunGas(uint256 id, LessonBook.Lesson memory l) internal returns (uint256) {
        bytes memory inputs = new bytes((uint256(l.nIn) + 7) / 8);
        return this.coldRunGas(
            l.stateful ? abi.encodeCall(ICircuits.step, (id, "", inputs)) : abi.encodeCall(ICircuits.eval, (id, inputs))
        );
    }

    /// Runs `run` on the processor once while recording every account it touches, makes each of them
    /// cold again with its storage, and measures the run. External, so that all of it happens inside
    /// one transaction and the measured run is not a transaction of its own.
    function coldRunGas(bytes calldata run) external returns (uint256 used) {
        address processor = address(circuits);
        vm.startStateDiffRecording();
        (bool ok,) = processor.staticcall(run);
        Vm.AccountAccess[] memory touched = vm.stopAndReturnStateDiff();
        assertTrue(ok, "the run reverted");
        for (uint256 i = 0; i < touched.length; ++i) {
            _coolOne(touched[i].account);
            Vm.StorageAccess[] memory slots = touched[i].storageAccesses;
            for (uint256 j = 0; j < slots.length; ++j) {
                _coolOne(slots[j].account);
            }
        }
        uint256 g = gasleft();
        (ok,) = processor.staticcall(run);
        used = g - gasleft();
        assertTrue(ok, "the cold run reverted");
    }

    /// This test contract and the cheatcode address are left warm: they are not part of a run.
    function _coolOne(address account) internal {
        if (account != address(this) && account != address(vm)) vm.cool(account);
    }

    function _pad(string memory s, uint256 width) internal pure returns (string memory) {
        uint256 len = bytes(s).length;
        if (len >= width) return s;
        bytes memory spaces = new bytes(width - len);
        for (uint256 i = 0; i < spaces.length; i++) {
            spaces[i] = " ";
        }
        return string.concat(string(spaces), s);
    }

    function _padRight(string memory s, uint256 width) internal pure returns (string memory) {
        uint256 len = bytes(s).length;
        if (len >= width) return s;
        bytes memory spaces = new bytes(width - len);
        for (uint256 i = 0; i < spaces.length; i++) {
            spaces[i] = " ";
        }
        return string.concat(s, string(spaces));
    }
}
