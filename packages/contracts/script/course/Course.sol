// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {LessonBook} from "../../src/LessonBook.sol";
import {Netlist} from "./Netlist.sol";
import {Chips} from "./Chips.sol";

/// @title Course
/// @notice The 16 Sillu lessons as data: each lesson's pins, limits and test table, and the
///         reference chip that must pass it before the lesson goes live.
/// @dev Every expected output here comes from a plain model of what the chip should compute, written
///      without looking at the reference design. The reference chip is then run against the table
///      by the real Grader, so a wrong model or a wrong chip shows up as a failed lesson.
///
///      Limits are about twice the reference design, with a floor for the smallest lessons; memory
///      bits are twice the reference's, with a floor of four. The gas allowance per beat follows
///      from the limits, in _allowance.
library Course {
    uint256 internal constant LESSONS = 16;

    uint256 internal constant NOT = 1;
    uint256 internal constant AND = 2;
    uint256 internal constant OR = 3;
    uint256 internal constant XOR = 4;
    uint256 internal constant MUX = 5;
    uint256 internal constant HALF_ADDER = 6;
    uint256 internal constant FULL_ADDER = 7;
    uint256 internal constant ADDER4 = 8;
    uint256 internal constant INCREMENTER = 9;
    uint256 internal constant ZERO_DETECTOR = 10;
    uint256 internal constant DECODER = 11;
    uint256 internal constant MEMORY_BIT = 12;
    uint256 internal constant REGISTER4 = 13;
    uint256 internal constant COUNTER4 = 14;
    uint256 internal constant ALU = 15;
    uint256 internal constant SILLU4 = 16;

    /// Sillu-4 opcodes.
    uint256 private constant LDI = 1;
    uint256 private constant ADD = 2;
    uint256 private constant NAND = 3;
    uint256 private constant JMP = 4;
    uint256 private constant JZ = 5;
    uint256 private constant JC = 6;

    /// LessonBook's MAX_INLINE_GAS, which a library cannot read from the contract. Were the two
    /// ever to differ upward, LessonBook would refuse the lesson, and every course test adds all 16.
    uint256 private constant INLINE_GAS = 15_000_000;

    uint256 private constant PROGRAM_BEATS = 16;
    uint256 private constant PROGRAMS = 32;

    error NoSuchLesson(uint256 lessonId);

    function name(uint256 lessonId) internal pure returns (string memory) {
        if (lessonId == NOT) return "NOT gate";
        if (lessonId == AND) return "AND gate";
        if (lessonId == OR) return "OR gate";
        if (lessonId == XOR) return "XOR gate";
        if (lessonId == MUX) return "Multiplexer";
        if (lessonId == HALF_ADDER) return "Half adder";
        if (lessonId == FULL_ADDER) return "Full adder";
        if (lessonId == ADDER4) return "4-bit adder";
        if (lessonId == INCREMENTER) return "Incrementer";
        if (lessonId == ZERO_DETECTOR) return "Zero detector";
        if (lessonId == DECODER) return "Instruction decoder";
        if (lessonId == MEMORY_BIT) return "Memory bit";
        if (lessonId == REGISTER4) return "4-bit register";
        if (lessonId == COUNTER4) return "4-bit counter";
        if (lessonId == ALU) return "ALU";
        if (lessonId == SILLU4) return "Sillu-4 computer";
        revert NoSuchLesson(lessonId);
    }

    /// Lessons come in order: each one requires the one before it.
    function requiredLessons(uint256 lessonId) internal pure returns (uint256[] memory required) {
        if (lessonId <= 1) return new uint256[](0);
        required = new uint256[](1);
        required[0] = lessonId - 1;
    }

    function lesson(uint256 lessonId) internal pure returns (LessonBook.Lesson memory l, bytes memory tests) {
        (l, tests) = _lesson(lessonId);
        l.gasPerBeat = _allowance(l);
    }

    function _lesson(uint256 lessonId) private pure returns (LessonBook.Lesson memory l, bytes memory tests) {
        if (lessonId == NOT) return _truthTable(lessonId, 1, 1, 8);
        if (lessonId == AND || lessonId == OR) return _truthTable(lessonId, 2, 1, 8);
        if (lessonId == XOR) return _truthTable(lessonId, 2, 1, 12);
        if (lessonId == MUX) return _truthTable(lessonId, 3, 1, 12);
        if (lessonId == HALF_ADDER) return _truthTable(lessonId, 2, 2, 16);
        if (lessonId == FULL_ADDER) return _truthTable(lessonId, 3, 2, 24);
        if (lessonId == INCREMENTER) return _truthTable(lessonId, 4, 4, 32);
        if (lessonId == ZERO_DETECTOR) return _truthTable(lessonId, 4, 1, 24);
        if (lessonId == DECODER) return _truthTable(lessonId, 3, 6, 48);
        if (lessonId == ADDER4) return _adder();
        if (lessonId == ALU) return _alu();
        if (lessonId == MEMORY_BIT) return _memoryBit();
        if (lessonId == REGISTER4) return _register();
        if (lessonId == COUNTER4) return _counter();
        if (lessonId == SILLU4) return _computer();
        revert NoSuchLesson(lessonId);
    }

    /// The reference chip for a lesson. `ids[k]` is the chip the same maker passed lesson k with,
    /// for the lessons whose reference design reuses an earlier one.
    function referenceChip(uint256 lessonId, address processor, uint256[17] memory ids)
        internal
        pure
        returns (Netlist.Chip memory)
    {
        if (lessonId == NOT) return Chips.notGate();
        if (lessonId == AND) return Chips.andGate();
        if (lessonId == OR) return Chips.orGate();
        if (lessonId == XOR) return Chips.xorGate();
        if (lessonId == MUX) return Chips.mux();
        if (lessonId == HALF_ADDER) return Chips.halfAdder();
        if (lessonId == FULL_ADDER) return Chips.fullAdder();
        if (lessonId == ADDER4) return Chips.adder4(processor, ids[FULL_ADDER]);
        if (lessonId == INCREMENTER) return Chips.incrementer4();
        if (lessonId == ZERO_DETECTOR) return Chips.isZero4();
        if (lessonId == DECODER) return Chips.decoder3();
        if (lessonId == MEMORY_BIT) return Chips.memoryBit();
        if (lessonId == REGISTER4) return Chips.register4(processor, ids[MEMORY_BIT]);
        if (lessonId == COUNTER4) return Chips.counter4(processor, ids[INCREMENTER]);
        if (lessonId == ALU) return Chips.alu4(processor, ids[ADDER4]);
        if (lessonId == SILLU4) {
            return Chips.cpu4(
                Chips.CpuParts(processor, ids[DECODER], ids[ZERO_DETECTOR], ids[INCREMENTER], ids[ALU])
            );
        }
        revert NoSuchLesson(lessonId);
    }

    /// What a chip without memory should answer for one input, by lesson.
    function model(uint256 lessonId, uint256 v) internal pure returns (uint256) {
        if (lessonId == NOT) return (v ^ 1) & 1;
        if (lessonId == AND) return (v & 1) & (v >> 1);
        if (lessonId == OR) return (v & 1) | (v >> 1);
        if (lessonId == XOR) return (v & 1) ^ (v >> 1);
        if (lessonId == MUX) return (v >> 2) == 1 ? (v >> 1) & 1 : v & 1;
        if (lessonId == HALF_ADDER) return (v & 1) + (v >> 1);
        if (lessonId == FULL_ADDER) return (v & 1) + ((v >> 1) & 1) + (v >> 2);
        if (lessonId == ADDER4) return (v & 15) + ((v >> 4) & 15) + (v >> 8);
        if (lessonId == INCREMENTER) return (v + 1) & 15;
        if (lessonId == ZERO_DETECTOR) return v == 0 ? 1 : 0;
        if (lessonId == DECODER) return v >= 1 && v <= 6 ? 1 << (v - 1) : 0;
        revert NoSuchLesson(lessonId);
    }

    /// The ALU. op: 0 keep a, 1 load b, 2 add, 3 NAND. Returns the result in bits 0 to 3 and the
    /// next carry flag in bit 4. Only an add changes the flag.
    function aluModel(uint256 a, uint256 b, uint256 op, uint256 flag) internal pure returns (uint256) {
        if (op == 1) return b | (flag << 4);
        if (op == 2) return a + b;
        if (op == 3) return ((a & b) ^ 15) | (flag << 4);
        return a | (flag << 4);
    }

    /// One instruction of Sillu-4: a 3-bit opcode in the low bits, a 4-bit operand above it.
    function cpuModel(uint256 pc, uint256 acc, uint256 flag, uint256 ins)
        internal
        pure
        returns (uint256, uint256, uint256)
    {
        uint256 op = ins & 7;
        uint256 n = ins >> 3;
        bool jump = op == JMP || (op == JZ && acc == 0) || (op == JC && flag == 1);
        uint256 r = aluModel(acc, n, op <= 3 ? op : 0, flag);
        return (jump ? n : (pc + 1) & 15, r & 15, r >> 4);
    }

    /// The ALU's input pins for one case: a, b, the three one-hot control lines, the carry flag.
    function aluInput(uint256 a, uint256 b, uint256 op, uint256 flag) internal pure returns (uint256) {
        return a | (b << 4) | ((op == 0 ? 0 : 1 << (op - 1)) << 8) | (flag << 11);
    }

    function instruction(uint256 op, uint256 n) internal pure returns (uint256) {
        return op | (n << 3);
    }

    function _spec(uint32 nIn, uint32 nOut, uint32 maxParts, uint32 maxGates, uint32 maxReuses)
        private
        pure
        returns (LessonBook.Lesson memory l)
    {
        l.nIn = nIn;
        l.nOut = nOut;
        l.beats = 1;
        l.maxParts = maxParts;
        l.maxGates = maxGates;
        l.maxReuses = maxReuses;
        // A NAND record is 7 bytes; the longest reuse record in the course is 67.
        l.maxNetlistBytes = 7 * maxParts + 80 * maxReuses;
    }

    /// The gas a chip gets per beat. Measured on a fork of X Layer by test/Allowance.fork.t.sol, one
    /// cold beat of the dearest chip a lesson allows costs about 16,700, plus 2,310 per gate, 58,300
    /// per reused chip with the widest pins in the course, and 1,410 per memory bit for each reused
    /// chip, since every level of reuse copies the memory below it bit by bit. Each figure here is
    /// at least one and a half times its measured cost. A lesson graded inside its tape-out is held
    /// to its share of LessonBook's MAX_INLINE_GAS; the same test shows that share still clears the
    /// bar for the lessons it holds back.
    function _allowance(LessonBook.Lesson memory l) private pure returns (uint32) {
        uint256 reuses = l.maxReuses;
        uint256 gas = 4_000 * uint256(l.maxGates) + 90_000 * reuses + 2_200 * uint256(l.maxStateBits) * reuses + 100_000;
        if (l.tests == 0) {
            uint256 share = INLINE_GAS / (uint256(l.runs) * l.beats);
            if (gas > share) gas = share;
        }
        // Below LessonBook's MAX_GAS_PER_BEAT of 5,000,000 for every course lesson, so it fits.
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint32(gas);
    }

    function _truthTable(uint256 lessonId, uint32 nIn, uint32 nOut, uint32 maxGates)
        private
        pure
        returns (LessonBook.Lesson memory l, bytes memory tests)
    {
        l = _spec(nIn, nOut, maxGates, maxGates, 0);
        l.runs = uint32(1 << nIn);
        tests = new bytes(2 * l.runs);
        for (uint256 v = 0; v < l.runs; ++v) {
            tests[2 * v] = bytes1(uint8(v));
            tests[2 * v + 1] = bytes1(uint8(model(lessonId, v)));
        }
    }

    /// 512 inputs, too many to check each on chain. Eight chosen cases come first and are always
    /// checked; 16 more are picked by a block hash from the other 504. A chip wrong on a share p of
    /// those 504 passes with chance (1 - p)^16: 18 percent at p = 0.10, 1 percent at p = 0.25.
    function _adder() private pure returns (LessonBook.Lesson memory l, bytes memory tests) {
        l = _spec(9, 5, 96, 96, 8);
        l.runs = 512;
        l.tests = 24;
        l.fixedTests = 8;

        uint256[8] memory chosen = [
            _sum(0, 0, 0),
            _sum(15, 15, 1),
            _sum(15, 1, 0),
            _sum(1, 15, 0),
            _sum(8, 8, 0),
            _sum(7, 8, 1),
            _sum(5, 10, 0),
            _sum(0, 0, 1)
        ];
        tests = new bytes(3 * 512);
        uint256 row = 0;
        for (uint256 i = 0; i < 8; ++i) {
            row = _putWideIn(tests, row, chosen[i], model(ADDER4, chosen[i]));
        }
        for (uint256 v = 0; v < 512; ++v) {
            if (!_among(chosen, v)) row = _putWideIn(tests, row, v, model(ADDER4, v));
        }
    }

    /// 2,048 valid inputs: every a and b, one control line or none, either flag. Eight chosen cases
    /// first, then 16 picked by a block hash from the other 2,040, with the same odds as the adder.
    function _alu() private pure returns (LessonBook.Lesson memory l, bytes memory tests) {
        l = _spec(12, 5, 128, 192, 12);
        l.runs = 2048;
        l.tests = 24;
        l.fixedTests = 8;

        uint256[8] memory chosen = [
            aluInput(0, 0, 0, 0),
            aluInput(15, 15, 2, 0),
            aluInput(9, 6, 1, 1),
            aluInput(15, 1, 2, 1),
            aluInput(10, 12, 3, 0),
            aluInput(15, 15, 3, 1),
            aluInput(7, 0, 0, 1),
            aluInput(8, 8, 2, 0)
        ];
        tests = new bytes(3 * 2048);
        uint256 row = 0;
        for (uint256 i = 0; i < 8; ++i) {
            row = _putWideIn(tests, row, chosen[i], _aluOf(chosen[i]));
        }
        for (uint256 op = 0; op < 4; ++op) {
            for (uint256 flag = 0; flag < 2; ++flag) {
                for (uint256 ab = 0; ab < 256; ++ab) {
                    uint256 v = aluInput(ab & 15, ab >> 4, op, flag);
                    if (!_among(chosen, v)) row = _putWideIn(tests, row, v, _aluOf(v));
                }
            }
        }
    }

    /// One run of 12 beats that takes the bit through every case: holding 0 and 1 against either
    /// data value, and loading 0 and 1 over either stored value. Inputs: data, then load.
    function _memoryBit() private pure returns (LessonBook.Lesson memory l, bytes memory tests) {
        l = _spec(2, 1, 16, 16, 0);
        l.stateful = true;
        l.maxStateBits = 4;
        l.runs = 1;
        l.beats = 12;

        uint8[12] memory inputs = [0, 1, 2, 3, 0, 1, 3, 2, 0, 3, 0, 2];
        tests = new bytes(2 * 12);
        uint256 q = 0;
        for (uint256 beat = 0; beat < 12; ++beat) {
            tests[2 * beat] = bytes1(inputs[beat]);
            tests[2 * beat + 1] = bytes1(uint8(q));
            if (inputs[beat] >> 1 == 1) q = inputs[beat] & 1;
        }
    }

    /// One run of 16 beats: load all ones, hold, load zero, hold, load each alternating pattern,
    /// then eight more loads and holds. Inputs: four data bits, then load.
    function _register() private pure returns (LessonBook.Lesson memory l, bytes memory tests) {
        l = _spec(5, 4, 32, 64, 8);
        l.stateful = true;
        l.maxStateBits = 8;
        l.runs = 1;
        l.beats = 16;

        uint8[16] memory inputs = [
            0x1F, 0x00, 0x05, 0x10, 0x0F, 0x1A, 0x15, 0x0A, 0x03, 0x1C, 0x0C, 0x17, 0x08, 0x11, 0x0E, 0x00
        ];
        tests = new bytes(2 * 16);
        uint256 q = 0;
        for (uint256 beat = 0; beat < 16; ++beat) {
            tests[2 * beat] = bytes1(inputs[beat]);
            tests[2 * beat + 1] = bytes1(uint8(q));
            if (inputs[beat] >> 4 == 1) q = inputs[beat] & 15;
        }
    }

    /// One run of 20 beats: count from 0 past 15 and around, reset twice, count again. The output
    /// is the value the counter will hold next. Input: reset.
    function _counter() private pure returns (LessonBook.Lesson memory l, bytes memory tests) {
        l = _spec(1, 4, 48, 64, 4);
        l.stateful = true;
        l.maxStateBits = 8;
        l.runs = 1;
        l.beats = 20;

        tests = new bytes(2 * 20);
        uint256 q = 0;
        for (uint256 beat = 0; beat < 20; ++beat) {
            uint256 reset = beat == 17 || beat == 18 ? 1 : 0;
            q = reset == 1 ? 0 : (q + 1) & 15;
            tests[2 * beat] = bytes1(uint8(reset));
            tests[2 * beat + 1] = bytes1(uint8(q));
        }
    }

    /// 32 recorded programs of 16 instructions, each from a cleared machine. Two are chosen and
    /// always run: a countdown, and one that uses every opcode and takes or skips each kind of
    /// jump. One more is picked by a block hash from 30 random programs. A row is the instruction
    /// the program counter points at, then the outputs: next program counter, accumulator, flag.
    /// A computer right on both chosen programs and wrong on a share p of the 30 random ones passes
    /// with chance 1 - p: 90 percent at p = 0.10.
    function _computer() private pure returns (LessonBook.Lesson memory l, bytes memory tests) {
        l = _spec(7, 9, 96, 352, 20);
        l.stateful = true;
        l.maxStateBits = 18;
        l.runs = uint32(PROGRAMS);
        l.tests = 3;
        l.fixedTests = 2;
        l.beats = uint32(PROGRAM_BEATS);

        tests = new bytes(3 * PROGRAM_BEATS * PROGRAMS);
        uint256 row = 0;
        for (uint256 p = 0; p < PROGRAMS; ++p) {
            uint256[16] memory rom = program(p);
            uint256 pc = 0;
            uint256 acc = 0;
            uint256 flag = 0;
            for (uint256 beat = 0; beat < PROGRAM_BEATS; ++beat) {
                uint256 ins = rom[pc];
                (pc, acc, flag) = cpuModel(pc, acc, flag, ins);
                row = _putWideOut(tests, row, ins, pc | (acc << 4) | (flag << 8));
            }
        }
    }

    /// The ROM of recorded program `p`.
    function program(uint256 p) internal pure returns (uint256[16] memory rom) {
        if (p == 0) {
            // Count down from 5 to 0, then halt by jumping to itself.
            rom[0] = instruction(LDI, 5);
            rom[1] = instruction(ADD, 15);
            rom[2] = instruction(JZ, 4);
            rom[3] = instruction(JMP, 1);
            rom[4] = instruction(JMP, 4);
        } else if (p == 1) {
            rom[0] = instruction(LDI, 9);
            rom[1] = instruction(NAND, 12);
            rom[2] = instruction(ADD, 9);
            rom[3] = instruction(JC, 6);
            rom[4] = instruction(LDI, 1);
            rom[6] = instruction(JZ, 9);
            rom[7] = instruction(LDI, 2);
            rom[9] = instruction(ADD, 3);
            rom[10] = instruction(JC, 0);
            rom[11] = instruction(7, 0);
            rom[12] = instruction(NAND, 3);
            rom[14] = instruction(JMP, 14);
        } else {
            for (uint256 i = 0; i < 16; ++i) {
                rom[i] = uint256(keccak256(abi.encode("Sillu-4 program", p, i))) & 127;
            }
        }
    }

    function _sum(uint256 a, uint256 b, uint256 carry) private pure returns (uint256) {
        return a | (b << 4) | (carry << 8);
    }

    function _aluOf(uint256 v) private pure returns (uint256) {
        uint256 lines = (v >> 8) & 7;
        uint256 op = lines == 1 ? 1 : lines == 2 ? 2 : lines == 4 ? 3 : 0;
        return aluModel(v & 15, (v >> 4) & 15, op, v >> 11);
    }

    function _among(uint256[8] memory list, uint256 v) private pure returns (bool) {
        for (uint256 i = 0; i < 8; ++i) {
            if (list[i] == v) return true;
        }
        return false;
    }

    /// One row with two input bytes and one output byte, low byte first.
    function _putWideIn(bytes memory table, uint256 row, uint256 inputs, uint256 outputs)
        private
        pure
        returns (uint256)
    {
        uint256 offset = 3 * row;
        table[offset] = bytes1(uint8(inputs));
        table[offset + 1] = bytes1(uint8(inputs >> 8));
        table[offset + 2] = bytes1(uint8(outputs));
        return row + 1;
    }

    /// One row with one input byte and two output bytes, low byte first.
    function _putWideOut(bytes memory table, uint256 row, uint256 inputs, uint256 outputs)
        private
        pure
        returns (uint256)
    {
        uint256 offset = 3 * row;
        table[offset] = bytes1(uint8(inputs));
        table[offset + 1] = bytes1(uint8(outputs));
        table[offset + 2] = bytes1(uint8(outputs >> 8));
        return row + 1;
    }
}
