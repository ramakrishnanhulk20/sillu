// Not covered here: the Grader's own work around each beat (its BEAT_OVERHEAD, measured in test/Grader.fork.t.sol), deep nesting through chips with wider pins than the lesson's (wide pins are tried on reuses at the top level), a future X Layer gas repricing, and whether the chips compute anything useful. They are built to be dear to run, not correct, since only the gas of running them is measured, so they are taped out straight on a Sillu-terms processor and never graded.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Vm, console} from "forge-std/Test.sol";
import {SilluFixture} from "./SilluFixture.sol";
import {SilluTreasury} from "../src/SilluTreasury.sol";
import {LessonBook} from "../src/LessonBook.sol";
import {ICircuits, ITransistors} from "../src/interfaces/ITapeOut.sol";
import {Course} from "../script/course/Course.sol";
import {Netlist} from "../script/course/Netlist.sol";

/// Invariant G4a: every lesson gives a chip at least one and a half times the gas that the dearest
/// chip within the lesson's limits uses for one beat run cold, so the allowance never decides an
/// honest result. Each shape below sits at the limits: pins exactly the lesson's, own parts up to
/// maxParts, and gates, memory bits and reused chips, all counted through reuse, up to maxGates,
/// maxStateBits and maxReuses. Inputs and memory are all ones, which makes the processor set every
/// bit it can.
contract AllowanceForkTest is SilluFixture {
    using Netlist for Netlist.Chip;

    /// The widest pins any course lesson has: the ALU's 12 inputs and Sillu-4's 9 outputs.
    uint32 internal constant WIDEST_IN = 12;
    uint32 internal constant WIDEST_OUT = 9;

    /// A chip at the top of a shape, with what the Grader would count when it is submitted.
    struct Top {
        uint256 id;
        uint256 ownParts;
        uint256 reuses;
        uint256 netlistBytes;
    }

    /// The pins of the chips reused inside a shape.
    struct Pins {
        uint32 nIn;
        uint32 nOut;
    }

    /// One shape's cold beat, and whether that beat finished when given exactly the allowance.
    struct Row {
        string shape;
        uint256 gas;
        bool finished;
    }

    address internal maker = makeAddr("maker");
    ICircuits internal circuits;
    ITransistors internal parts;
    uint256 internal fee;

    function setUp() public {
        _fork();
        SilluTreasury treasury = _deployTreasury(makeAddr("payout"));
        circuits = treasury.circuits();
        parts = treasury.transistors();
        fee = circuits.TAPEOUT_FEE();
        vm.deal(maker, 1000 ether);
    }

    function test_Allowance_IsAtLeastOneAndAHalfTimesTheDearestColdBeat() public {
        Row[][17] memory rows;
        for (uint256 k = 1; k <= Course.LESSONS; ++k) {
            rows[k] = this.measureLesson(k);
        }

        console.log("");
        console.log("ALLOWANCE. Every shape at each lesson's limits, one beat run cold, against the gas the");
        console.log("lesson gives a chip per beat. The bar is a ratio of 1.5 for the dearest shape, marked *.");
        console.log("");
        console.log("  lesson               | shape                        | cold beat gas | allowance | ratio");
        uint256[17] memory dearest;
        for (uint256 k = 1; k <= Course.LESSONS; ++k) {
            (LessonBook.Lesson memory l,) = Course.lesson(k);
            for (uint256 i = 1; i < rows[k].length; ++i) {
                if (rows[k][i].gas > rows[k][dearest[k]].gas) dearest[k] = i;
            }
            for (uint256 i = 0; i < rows[k].length; ++i) {
                console.log(_line(Course.name(k), rows[k][i], l.gasPerBeat, i == dearest[k]));
            }
        }

        for (uint256 k = 1; k <= Course.LESSONS; ++k) {
            (LessonBook.Lesson memory l,) = Course.lesson(k);
            assertGe(
                uint256(l.gasPerBeat) * 2,
                rows[k][dearest[k]].gas * 3,
                string.concat(Course.name(k), ": allowance under 1.5 times the dearest cold beat")
            );
            for (uint256 i = 0; i < rows[k].length; ++i) {
                assertTrue(
                    rows[k][i].finished,
                    string.concat(Course.name(k), ", ", rows[k][i].shape, ": a cold beat does not finish inside the allowance")
                );
            }
        }
    }

    /// Builds every shape at one lesson's limits and measures each one's cold beat. External, so
    /// that each lesson's netlists live in memory that is dropped when it returns.
    function measureLesson(uint256 lessonId) external returns (Row[] memory rows) {
        (LessonBook.Lesson memory l,) = Course.lesson(lessonId);
        Row[] memory found = new Row[](12);
        uint256 n = 0;
        Pins memory own = Pins(l.nIn, l.nOut);

        found[n++] = _measure(l, _chain(l, false), "chain of gates");
        if (l.stateful) found[n++] = _measure(l, _chain(l, true), "chain with memory");
        if (l.maxReuses != 0) {
            found[n++] = _measure(l, _deep(l, false), "deepest");
            found[n++] = _measure(l, _wide(l, own, false, false), "widest");
            found[n++] = _measure(l, _wide(l, own, false, true), "widest distinct");
            uint32 widestOut = uint32(_min(WIDEST_OUT, l.maxGates / l.maxReuses));
            Pins memory wide = Pins(WIDEST_IN, widestOut);
            found[n++] = _measure(l, _wide(l, wide, false, false), "widest pins");
            found[n++] = _measure(l, _wide(l, wide, false, true), "widest pins distinct");
            if (l.stateful) {
                found[n++] = _measure(l, _deep(l, true), "deepest with memory");
                found[n++] = _measure(l, _wide(l, own, true, false), "widest with memory");
                found[n++] = _measure(l, _wide(l, own, true, true), "widest distinct with memory");
                found[n++] = _measure(l, _memoryAtTheBottom(l), "memory at the bottom");
            }
        }
        rows = new Row[](n);
        for (uint256 i = 0; i < n; ++i) {
            rows[i] = found[i];
        }
    }

    /// Shape a: the chip's own parts, up to maxParts, each reading the one before. With memory, as
    /// many of them as the memory limit allows are LATCHes.
    function _chain(LessonBook.Lesson memory l, bool memory_) internal returns (Top memory) {
        Netlist.Chip memory c = Netlist.start(l.nIn);
        _fill(c, l.maxParts, memory_ ? _min(l.maxParts, l.maxStateBits) : 0);
        return Top(_tape(c, l.nOut), l.maxParts, 0, c.nl.length);
    }

    /// Shape b: a chip reused by a chip reused by a chip, maxReuses levels deep. The top holds as
    /// many own parts as it may; the rest of the gate limit is spread over the levels below, the
    /// innermost keeping at least one part per output pin. With memory, the memory limit is filled
    /// from the innermost level up.
    function _deep(LessonBook.Lesson memory l, bool memory_) internal returns (Top memory) {
        Pins memory pins = Pins(l.nIn, l.nOut);
        uint256 topOwn = _min(l.maxParts, l.maxGates - l.nOut);
        (uint256 inner, uint256 memoryLeft) =
            _nest(pins, l.maxGates - topOwn, l.maxReuses, memory_ ? l.maxStateBits : 0);
        Netlist.Chip memory c = Netlist.start(l.nIn);
        _fill(c, topOwn, _min(topOwn, memoryLeft));
        _reuse(c, inner, pins);
        return Top(_tape(c, l.nOut), topOwn, l.maxReuses, c.nl.length);
    }

    /// `levels` chips, each reusing the one before, sharing `total` parts: an even share each, the
    /// innermost taking what is left over and at least one part per output pin. Memory bits are
    /// placed from the innermost chip up while `memoryLeft` lasts.
    function _nest(Pins memory pins, uint256 total, uint256 levels, uint256 memoryLeft)
        internal
        returns (uint256 inner, uint256 left)
    {
        uint256 leafParts = _max(pins.nOut, total - (levels - 1) * (total / levels));
        uint256 levelParts = levels > 1 ? (total - leafParts) / (levels - 1) : 0;
        left = memoryLeft;
        for (uint256 level = 0; level < levels; ++level) {
            uint256 count = level == 0 ? leafParts : levelParts;
            uint256 bits = _min(count, left);
            left -= bits;
            inner = _helper(pins, count, bits, inner);
        }
    }

    /// Shape c, and shape e with wider pins: maxReuses reuses at the top of the largest leaf the
    /// gate limit allows. With `distinct`, every reuse is a different chip, so none of them finds
    /// its storage warm. With memory, a shared leaf holds its share of the memory limit, since its
    /// bits count once per reuse, and distinct leaves fill the limit in order.
    function _wide(LessonBook.Lesson memory l, Pins memory pins, bool memory_, bool distinct)
        internal
        returns (Top memory)
    {
        uint256 leafParts = l.maxGates / l.maxReuses;
        assertGe(leafParts, pins.nOut, "a leaf too small to drive its outputs");
        uint256 topOwn = _min(l.maxParts, l.maxGates - l.maxReuses * leafParts);
        uint256 memoryLeft = memory_ ? l.maxStateBits : 0;
        uint256 leafMemory = distinct
            ? _min(l.maxReuses * leafParts, memoryLeft)
            : l.maxReuses * _min(leafParts, memoryLeft / l.maxReuses);

        Netlist.Chip memory c = Netlist.start(l.nIn);
        _fill(c, topOwn, _min(topOwn, memoryLeft - leafMemory));
        _reuseLeaves(c, pins, leafParts, l.maxReuses, leafMemory, distinct);
        return Top(_tape(c, l.nOut), topOwn, l.maxReuses, c.nl.length);
    }

    /// `count` reuses of leaves of `leafParts` parts holding `bits` memory bits between them: one
    /// shared leaf holding an equal share, or distinct leaves filled in order.
    function _reuseLeaves(
        Netlist.Chip memory c,
        Pins memory pins,
        uint256 leafParts,
        uint256 count,
        uint256 bits,
        bool distinct
    ) internal {
        uint256 leaf;
        for (uint256 r = 0; r < count; ++r) {
            if (distinct || r == 0) {
                uint256 held = distinct ? _min(leafParts, bits) : bits / count;
                if (distinct) bits -= held;
                leaf = _helper(pins, leafParts, held, 0);
            }
            _reuse(c, leaf, pins);
        }
    }

    /// Shape f: the deepest nesting with the lesson's whole memory limit held by the innermost
    /// chip, so every level above it copies all of it on every beat. The rest of the gate limit is
    /// spread as gates over the levels and the top.
    function _memoryAtTheBottom(LessonBook.Lesson memory l) internal returns (Top memory) {
        Pins memory pins = Pins(l.nIn, l.nOut);
        uint256 leafParts = _max(l.maxStateBits, l.nOut);
        uint256 topOwn = _min(l.maxParts, l.maxGates - leafParts);
        uint256 rest = l.maxGates - leafParts - topOwn;
        uint256 levelParts = l.maxReuses > 1 ? rest / (l.maxReuses - 1) : 0;
        leafParts += rest - levelParts * (l.maxReuses - 1);

        uint256 inner = _helper(pins, leafParts, l.maxStateBits, 0);
        for (uint256 level = 1; level < l.maxReuses; ++level) {
            inner = _helper(pins, levelParts, 0, inner);
        }
        Netlist.Chip memory c = Netlist.start(l.nIn);
        _fill(c, topOwn, 0);
        _reuse(c, inner, pins);
        return Top(_tape(c, l.nOut), topOwn, l.maxReuses, c.nl.length);
    }

    /// A reused chip: `count` parts of its own, `bits` of them LATCHes, then a reuse of `inner`,
    /// which has the same pins, unless that is zero.
    function _helper(Pins memory pins, uint256 count, uint256 bits, uint256 inner) internal returns (uint256) {
        Netlist.Chip memory c = Netlist.start(pins.nIn);
        _fill(c, count, bits);
        if (inner != 0) _reuse(c, inner, pins);
        return _tape(c, pins.nOut);
    }

    /// `latches` LATCHes that each load a one, so every one of them sets its bit of the next memory,
    /// then NAND gates up to `count` in a chain, each reading the signal before it.
    function _fill(Netlist.Chip memory c, uint256 count, uint256 latches) internal pure {
        for (uint256 i = 0; i < latches; ++i) {
            (, uint256 pos) = c.latch();
            c.drive(pos, Netlist.HIGH);
        }
        uint24 last = c.next - 1;
        for (uint256 i = latches; i < count; ++i) {
            last = c.nand(last, last);
        }
    }

    /// One reuse of `inner`, its inputs fed from the chip's input pins in turn.
    function _reuse(Netlist.Chip memory c, uint256 inner, Pins memory pins) internal view {
        uint24[] memory ins = new uint24[](pins.nIn);
        for (uint256 i = 0; i < pins.nIn; ++i) {
            ins[i] = c.pin(i % c.nIn);
        }
        c.ref(address(circuits), inner, ins, uint8(pins.nOut));
    }

    function _tape(Netlist.Chip memory c, uint32 nOut) internal returns (uint256 id) {
        if (c.nands > 0) _buyParts(maker, parts, parts.NAND(), c.nands);
        if (c.latches > 0) _buyParts(maker, parts, parts.LATCH(), c.latches);
        vm.prank(maker);
        id = circuits.tapeout{value: fee}(c.nl, c.nIn, nOut);
    }

    /// Checks the chip is one the lesson would accept, then measures its cold beat.
    function _measure(LessonBook.Lesson memory l, Top memory top, string memory shape)
        internal
        returns (Row memory row)
    {
        (uint32 nIn, uint32 nOut, uint32 stateBits, uint32 gates) = circuits.circuitInfo(top.id);
        assertEq(nIn, l.nIn, string.concat(shape, ": input pins"));
        assertEq(nOut, l.nOut, string.concat(shape, ": output pins"));
        assertLe(top.ownParts, l.maxParts, string.concat(shape, ": own parts"));
        assertLe(gates, l.maxGates, string.concat(shape, ": gates through reuse"));
        assertLe(stateBits, l.maxStateBits, string.concat(shape, ": memory bits through reuse"));
        assertLe(top.reuses, l.maxReuses, string.concat(shape, ": reused chips"));
        assertLe(top.netlistBytes, l.maxNetlistBytes, string.concat(shape, ": netlist bytes"));

        row.shape = shape;
        (row.gas, row.finished) = _coldBeat(top.id, l, stateBits);
    }

    /// One beat as the first thing a transaction does. The beat is run once while every account it
    /// touches is recorded; each of those is then made cold again, with its storage, and the beat is
    /// measured. It is also run once more from cold with exactly the lesson's allowance, as the
    /// Grader gives it, to show that the allowance is enough even where nesting holds back gas.
    function _coldBeat(uint256 id, LessonBook.Lesson memory l, uint256 stateBits)
        internal
        returns (uint256 used, bool finished)
    {
        bytes memory inputs = _ones(l.nIn);
        bytes memory beat = l.stateful
            ? abi.encodeCall(ICircuits.step, (id, _ones(stateBits), inputs))
            : abi.encodeCall(ICircuits.eval, (id, inputs));
        address processor = address(circuits);

        vm.startStateDiffRecording();
        (bool ok,) = processor.staticcall(beat);
        Vm.AccountAccess[] memory touched = vm.stopAndReturnStateDiff();
        assertTrue(ok, "the beat reverted");

        _cool(touched);
        uint256 before = gasleft();
        (ok,) = processor.staticcall(beat);
        used = before - gasleft();
        assertTrue(ok, "the cold beat reverted");

        _cool(touched);
        (finished,) = processor.staticcall{gas: l.gasPerBeat}(beat);
    }

    function _cool(Vm.AccountAccess[] memory touched) internal {
        for (uint256 i = 0; i < touched.length; ++i) {
            _coolOne(touched[i].account);
            Vm.StorageAccess[] memory slots = touched[i].storageAccesses;
            for (uint256 j = 0; j < slots.length; ++j) {
                _coolOne(slots[j].account);
            }
        }
    }

    /// This test contract and the cheatcode address are left warm: they are not part of a beat.
    function _coolOne(address account) internal {
        if (account != address(this) && account != address(vm)) vm.cool(account);
    }

    function _line(string memory lesson, Row memory row, uint32 allowance, bool dearest)
        internal
        pure
        returns (string memory)
    {
        uint256 hundredths = uint256(allowance) * 100 / row.gas;
        return string.concat(
            "  ",
            _padRight(lesson, 20),
            " | ",
            _padRight(string.concat(row.shape, dearest ? " *" : ""), 28),
            " | ",
            _pad(vm.toString(row.gas), 13),
            " | ",
            _pad(vm.toString(uint256(allowance)), 9),
            " | ",
            vm.toString(hundredths / 100),
            ".",
            hundredths % 100 < 10 ? "0" : "",
            vm.toString(hundredths % 100),
            row.finished ? "" : "  does not finish inside the allowance"
        );
    }

    function _ones(uint256 bits) internal pure returns (bytes memory b) {
        b = new bytes((bits + 7) / 8);
        for (uint256 i = 0; i < b.length; ++i) {
            b[i] = 0xff;
        }
    }

    function _min(uint256 a, uint256 b) internal pure returns (uint256) {
        return a < b ? a : b;
    }

    function _max(uint256 a, uint256 b) internal pure returns (uint256) {
        return a > b ? a : b;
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
