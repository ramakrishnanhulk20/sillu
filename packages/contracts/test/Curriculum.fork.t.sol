// Not covered here: the Grader (it does not exist yet, so the grading costs derived from these numbers are arithmetic, not measurements), designs other than the reference ones (a learner's chip may be larger, up to the lesson's gate budget), per-learner variants, and X Layer's L1 data fee, charged in OKB on top of gas.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Vm, console} from "forge-std/Test.sol";
import {SilluFixture} from "./SilluFixture.sol";
import {Netlist} from "../script/course/Netlist.sol";
import {Chips} from "../script/course/Chips.sol";
import {SilluTreasury} from "../src/SilluTreasury.sol";
import {ICircuits, ITransistors} from "../src/interfaces/ITapeOut.sol";

/// Runs a chip twice in one transaction: the first run pays for cold storage and accounts, the second
/// is what every later test in the same grading transaction would pay.
contract GasMeter {
    uint256 public runs;

    function evalTwice(ICircuits c, uint256 id, bytes calldata inputs) external returns (uint256 cold, uint256 warm) {
        runs++;
        uint256 g = gasleft();
        c.eval(id, inputs);
        cold = g - gasleft();
        g = gasleft();
        c.eval(id, inputs);
        warm = g - gasleft();
    }

    function stepTwice(ICircuits c, uint256 id, bytes calldata state, bytes calldata inputs)
        external
        returns (uint256 cold, uint256 warm)
    {
        runs++;
        uint256 g = gasleft();
        c.step(id, state, inputs);
        cold = g - gasleft();
        g = gasleft();
        c.step(id, state, inputs);
        warm = g - gasleft();
    }
}

/// Every lesson's reference chip, taped out on a fork of X Layer through the Sillu processor, checked
/// against a plain Solidity model of what it should compute, then measured.
contract CurriculumForkTest is SilluFixture {
    struct Lesson {
        string name;
        uint256 id;
        uint32 nIn;
        uint32 nOut;
        uint32 nState;
        uint32 nands;
        uint32 latches;
        uint32 gateCount;
        uint32 reuses;
        uint256 tapeoutGas;
    }

    address internal learner = makeAddr("learner");
    ICircuits internal circuits;
    ITransistors internal parts;
    GasMeter internal meter;
    uint256 internal fee;

    Lesson[] internal lessons;
    mapping(uint256 => uint32) internal reusesOf;

    uint256 internal notId;
    uint256 internal andId;
    uint256 internal orId;
    uint256 internal xorId;
    uint256 internal muxId;
    uint256 internal halfAdderId;
    uint256 internal fullAdderId;
    uint256 internal adderId;
    uint256 internal adderFlatId;
    uint256 internal incrementerId;
    uint256 internal isZeroId;
    uint256 internal decoderId;
    uint256 internal memoryBitId;
    uint256 internal registerId;
    uint256 internal counterId;
    uint256 internal aluId;
    uint256 internal cpuId;

    function setUp() public {
        _fork();
        SilluTreasury treasury = _deployTreasury(makeAddr("payout"));
        circuits = treasury.circuits();
        parts = treasury.transistors();
        meter = new GasMeter();
        fee = circuits.TAPEOUT_FEE();
        vm.deal(learner, 10 ether);
        address cpu = address(circuits);

        notId = _tape("NOT", Chips.notGate(), 1, 0);
        andId = _tape("AND", Chips.andGate(), 1, 0);
        orId = _tape("OR", Chips.orGate(), 1, 0);
        xorId = _tape("XOR", Chips.xorGate(), 1, 0);
        muxId = _tape("MUX", Chips.mux(), 1, 0);
        halfAdderId = _tape("Half adder", Chips.halfAdder(), 2, 0);
        fullAdderId = _tape("Full adder", Chips.fullAdder(), 2, 0);
        adderId = _tape("4-bit adder", Chips.adder4(cpu, fullAdderId), 5, 4 * (1 + reusesOf[fullAdderId]));
        adderFlatId = _tape("4-bit adder, nothing reused", Chips.adder4Flat(), 5, 0);
        incrementerId = _tape("Incrementer", Chips.incrementer4(), 4, 0);
        isZeroId = _tape("Zero detector", Chips.isZero4(), 1, 0);
        decoderId = _tape("Instruction decoder", Chips.decoder3(), 6, 0);
        memoryBitId = _tape("Memory bit", Chips.memoryBit(), 1, 0);
        registerId = _tape("4-bit register", Chips.register4(cpu, memoryBitId), 4, 4 * (1 + reusesOf[memoryBitId]));
        counterId = _tape("4-bit counter", Chips.counter4(cpu, incrementerId), 4, 1 + reusesOf[incrementerId]);
        aluId = _tape("ALU", Chips.alu4(cpu, adderId), 5, 1 + reusesOf[adderId]);
        Chips.CpuParts memory p = Chips.CpuParts(cpu, decoderId, isZeroId, incrementerId, aluId);
        cpuId = _tape(
            "Sillu-4 computer",
            Chips.cpu4(p),
            9,
            4 + reusesOf[decoderId] + reusesOf[isZeroId] + reusesOf[incrementerId] + reusesOf[aluId]
        );
    }

    function test_Gates_MatchTheirTruthTables() public view {
        for (uint256 v = 0; v < 2; v++) {
            assertEq(_run(notId, v), v ^ 1, "NOT");
        }
        for (uint256 v = 0; v < 4; v++) {
            uint256 a = v & 1;
            uint256 b = v >> 1;
            assertEq(_run(andId, v), a & b, "AND");
            assertEq(_run(orId, v), a | b, "OR");
            assertEq(_run(xorId, v), a ^ b, "XOR");
            assertEq(_run(halfAdderId, v), a + b, "half adder: sum then carry is a + b");
        }
        for (uint256 v = 0; v < 8; v++) {
            uint256 sel = v >> 2;
            assertEq(_run(muxId, v), sel == 1 ? (v >> 1) & 1 : v & 1, "MUX");
            assertEq(_run(fullAdderId, v), (v & 1) + ((v >> 1) & 1) + (v >> 2), "full adder");
        }
    }

    function test_Adders_AddEveryPairOfNumbers() public view {
        for (uint256 v = 0; v < 512; v++) {
            uint256 expected = (v & 15) + ((v >> 4) & 15) + (v >> 8);
            assertEq(_run(adderId, v), expected, "4-bit adder built from full adders");
            assertEq(_run(adderFlatId, v), expected, "4-bit adder with nothing reused");
        }
    }

    function test_Blocks_MatchTheirTruthTables() public view {
        for (uint256 v = 0; v < 16; v++) {
            assertEq(_run(incrementerId, v), (v + 1) & 15, "incrementer");
            assertEq(_run(isZeroId, v), v == 0 ? 1 : 0, "zero detector");
        }
        for (uint256 op = 0; op < 8; op++) {
            assertEq(_run(decoderId, op), op >= 1 && op <= 6 ? 1 << (op - 1) : 0, "decoder");
        }
    }

    function test_Memory_KeepsAndCounts() public view {
        bytes memory state;
        uint256 out;
        uint256 q;
        for (uint256 beat = 0; beat < 24; beat++) {
            uint256 r = uint256(keccak256(abi.encode("bit", beat)));
            uint256 d = r & 1;
            uint256 load = (r >> 1) & 1;
            (state, out) = _step(memoryBitId, state, d | (load << 1));
            assertEq(out, q, "memory bit shows what it holds");
            if (load == 1) q = d;
        }

        delete state;
        q = 0;
        for (uint256 beat = 0; beat < 32; beat++) {
            uint256 r = uint256(keccak256(abi.encode("register", beat)));
            uint256 d = r & 15;
            uint256 load = (r >> 4) & 1;
            (state, out) = _step(registerId, state, d | (load << 4));
            assertEq(out, q, "register shows what it holds");
            if (load == 1) q = d;
        }

        delete state;
        q = 0;
        for (uint256 beat = 0; beat < 48; beat++) {
            uint256 reset = beat == 20 || beat == 21 || beat == 40 ? 1 : 0;
            (state, out) = _step(counterId, state, reset);
            q = reset == 1 ? 0 : (q + 1) & 15;
            assertEq(out, q, "counter");
        }
    }

    function test_Alu_LoadsAddsAndNands() public view {
        for (uint256 op = 0; op < 4; op++) {
            for (uint256 ab = 0; ab < 256; ab++) {
                uint256 flag = (ab ^ (ab >> 3) ^ op) & 1;
                uint256 lines = op == 0 ? 0 : 1 << (op - 1);
                assertEq(_run(aluId, ab | (lines << 8) | (flag << 11)), _aluModel(ab & 15, ab >> 4, op, flag), "ALU");
            }
        }
    }

    /// Counts down from 5 to 0 and halts, with the chip's own program counter choosing each instruction.
    function test_Cpu_RunsACountdownProgramFromItsOwnProgramCounter() public view {
        uint8[5] memory rom = [_ins(1, 5), _ins(2, 15), _ins(5, 4), _ins(4, 1), _ins(4, 4)];
        bytes memory state;
        uint256 pc;
        uint256 acc;
        uint256 flag;
        uint256 out;
        for (uint256 beat = 0; beat < 40; beat++) {
            uint256 ins = rom[pc];
            (state, out) = _step(cpuId, state, ins);
            (pc, acc, flag) = _cpuModel(pc, acc, flag, ins);
            assertEq(out, pc | (acc << 4) | (flag << 8), "computer disagrees with its model");
        }
        assertEq(acc, 0, "counted down to zero");
        assertEq(pc, 4, "halted at the jump-to-self");
    }

    /// Every opcode from every kind of state: 300 random instructions, each beat checked against the model.
    function test_Cpu_MatchesItsModelOnRandomInstructions() public view {
        bytes memory state;
        uint256 pc;
        uint256 acc;
        uint256 flag;
        uint256 out;
        uint256[8] memory seen;
        for (uint256 beat = 0; beat < 300; beat++) {
            uint256 ins = uint256(keccak256(abi.encode("cpu", beat))) & 127;
            seen[ins & 7]++;
            (state, out) = _step(cpuId, state, ins);
            (pc, acc, flag) = _cpuModel(pc, acc, flag, ins);
            assertEq(out, pc | (acc << 4) | (flag << 8), "computer disagrees with its model");
        }
        for (uint256 op = 0; op < 8; op++) {
            assertGt(seen[op], 10, "an opcode was barely exercised");
        }
    }

    function test_PrintLessonTable() public {
        console.log("");
        console.log("LESSON TABLE. Reference chips on a fork of X Layer, through the Sillu processor.");
        console.log("  in/out/state = pins and memory bits. parts = NAND + LATCH bought and burned at tape-out.");
        console.log("  gates = every gate inside, counted through reuse. reuses = REF records inside, at every level.");
        console.log("  run gas = one test of the chip from a contract: first in a transaction, then each one after.");
        console.log("");
        console.log("  lesson                       | in | out | state | parts   | gates | reuses | tape-out gas | run gas, first | run gas, later");
        for (uint256 i = 0; i < lessons.length; i++) {
            Lesson memory l = lessons[i];
            (uint256 cold, uint256 warm) = l.nState == 0
                ? meter.evalTwice(circuits, l.id, hex"0000")
                : meter.stepTwice(circuits, l.id, "", hex"0000");
            console.log(
                string.concat(
                    "  ",
                    _padRight(l.name, 28),
                    " | ",
                    _pad(vm.toString(uint256(l.nIn)), 2),
                    " | ",
                    _pad(vm.toString(uint256(l.nOut)), 3),
                    " | ",
                    _pad(vm.toString(uint256(l.nState)), 5),
                    " | ",
                    _pad(string.concat(vm.toString(uint256(l.nands)), "+", vm.toString(uint256(l.latches))), 7),
                    " | ",
                    _pad(vm.toString(uint256(l.gateCount)), 5),
                    " | ",
                    _pad(vm.toString(uint256(l.reuses)), 6),
                    " | ",
                    _pad(vm.toString(l.tapeoutGas), 12),
                    " | ",
                    _pad(vm.toString(cold), 14),
                    " | ",
                    vm.toString(warm)
                )
            );
            assertGt(cold, warm, "the first run in a transaction costs more than a later one");
        }
    }

    function _tape(string memory name, Netlist.Chip memory chip, uint32 nOut, uint32 reuses) internal returns (uint256 id) {
        if (chip.nands > 0) _buyParts(learner, parts, 0, chip.nands);
        if (chip.latches > 0) _buyParts(learner, parts, 1, chip.latches);
        vm.prank(learner);
        id = circuits.tapeout{value: fee}(chip.nl, chip.nIn, nOut);
        uint256 gasUsed = _lastTxGas();
        (,, uint32 nState, uint32 gateCount) = circuits.circuitInfo(id);
        assertEq(parts.balanceOf(learner, 0), 0, "every NAND bought was burned");
        assertEq(parts.balanceOf(learner, 1), 0, "every LATCH bought was burned");
        reusesOf[id] = reuses;
        lessons.push(
            Lesson(name, id, chip.nIn, nOut, nState, chip.nands, chip.latches, gateCount, reuses, gasUsed)
        );
    }

    function _run(uint256 id, uint256 inputs) internal view returns (uint256) {
        return _bits(circuits.eval(id, abi.encodePacked(uint8(inputs), uint8(inputs >> 8))));
    }

    function _step(uint256 id, bytes memory state, uint256 inputs) internal view returns (bytes memory, uint256) {
        (bytes memory next, bytes memory out) = circuits.step(id, state, abi.encodePacked(uint8(inputs)));
        return (next, _bits(out));
    }

    /// Bit i of a packed vector is bit (i mod 8) of byte floor(i / 8), per TAP-02 section 5.
    function _bits(bytes memory packed) internal pure returns (uint256 v) {
        for (uint256 i = 0; i < packed.length; i++) {
            v |= uint256(uint8(packed[i])) << (8 * i);
        }
    }

    function _ins(uint8 op, uint8 n) internal pure returns (uint8) {
        return op | (n << 3);
    }

    /// op: 0 keep a, 1 load b, 2 add, 3 NAND. Returns r in bits 0..3 and the next carry flag in bit 4.
    function _aluModel(uint256 a, uint256 b, uint256 op, uint256 flag) internal pure returns (uint256) {
        if (op == 1) return b | (flag << 4);
        if (op == 2) return a + b;
        if (op == 3) return ((a & b) ^ 15) | (flag << 4);
        return a | (flag << 4);
    }

    function _cpuModel(uint256 pc, uint256 acc, uint256 flag, uint256 ins)
        internal
        pure
        returns (uint256, uint256, uint256)
    {
        uint256 op = ins & 7;
        uint256 n = ins >> 3;
        bool jump = op == 4 || (op == 5 && acc == 0) || (op == 6 && flag == 1);
        uint256 nextPc = jump ? n : (pc + 1) & 15;
        uint256 r = _aluModel(acc, n, op <= 3 ? op : 0, flag);
        return (nextPc, r & 15, r >> 4);
    }

    /// What the receipt would show: forge's isolated gas total is counted before refunds, and a
    /// transaction gets back at most a fifth of its gas (EIP-3529).
    function _lastTxGas() internal view returns (uint256) {
        Vm.Gas memory g = vm.lastFrameGas();
        uint256 used = g.gasTotalUsed;
        uint256 refund = g.gasRefunded > 0 ? uint256(int256(g.gasRefunded)) : 0;
        uint256 cap = used / 5;
        return used - (refund < cap ? refund : cap);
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
