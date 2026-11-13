// Not covered here: circuits with LATCH (step, not eval), REF chains deeper than 8, repeated evals in one transaction (later calls find storage warm and cost less), and X Layer's L1 data fee, which is charged in OKB on top of gas.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Vm, console} from "forge-std/Test.sol";
import {SilluFixture} from "./SilluFixture.sol";
import {SilluTreasury} from "../src/SilluTreasury.sol";
import {EvalProbe} from "../src/EvalProbe.sol";
import {ICircuits, ITransistors} from "../src/interfaces/ITapeOut.sol";

/// Forge runs every top-level call in a test as its own transaction (isolate = true by default since
/// Foundry 1.x), so each number below is what a fresh transaction pays: cold accounts, cold storage.
contract MeasureForkTest is SilluFixture {
    uint256 internal constant MAX_DEPTH = 8;
    uint256 internal constant SIZES = 5;

    address internal learner = makeAddr("learner");

    ICircuits internal circuits;
    ITransistors internal parts;
    EvalProbe internal probe;
    uint256 internal fee;
    uint256 internal nand;

    struct Run {
        uint256 id;
        uint256 evalGas;
        uint256 probeTxGas;
        uint256 tapeoutTxGas;
        uint256 netlistBytes;
        uint32 gateCount;
    }

    function setUp() public {
        _fork();
        SilluTreasury treasury = _deployTreasury(makeAddr("payout"));
        circuits = treasury.circuits();
        parts = treasury.transistors();
        probe = new EvalProbe();
        fee = circuits.TAPEOUT_FEE();
        nand = parts.NAND();
        vm.deal(learner, 100 ether);
    }

    function test_PrintGasTables() public {
        uint256[SIZES] memory gates = [uint256(1), 8, 64, 256, 1024];
        // The first tapeout on a new processor by a new learner also turns several storage slots from zero
        // to non-zero (nextId, the learner's NFT count), which costs extra once. Doing it first keeps that
        // one-time cost out of the size rows, and it is printed on its own line.
        Run memory first = _tapeOut(_nandChain(1), 1);
        Run[SIZES] memory chain;
        for (uint256 i = 0; i < SIZES; i++) {
            bytes memory nl = _nandChain(gates[i]);
            chain[i] = _tapeOut(nl, gates[i]);
            // A chain of n inverters on input 0 outputs 1 when n is odd.
            _evalFromProbe(chain[i], gates[i] % 2 == 1 ? bytes(hex"01") : bytes(hex"00"));
            assertEq(chain[i].gateCount, gates[i], "gateCount of a NAND chain");
        }

        Run[MAX_DEPTH + 1] memory refs;
        refs[0] = chain[0];
        for (uint256 d = 1; d <= MAX_DEPTH; d++) {
            refs[d] = _tapeOut(_refRecord(refs[d - 1].id), 0);
            _evalFromProbe(refs[d], hex"01");
            assertEq(refs[d].gateCount, 1, "REF chains still count one gate");
        }

        console.log("");
        console.log("TABLE 1. eval of a chain of NAND gates, called from EvalProbe (input 0x00)");
        console.log("  gates | eval gas inside EvalProbe | whole probe tx gas");
        for (uint256 i = 0; i < SIZES; i++) {
            console.log(_row3(gates[i], chain[i].evalGas, chain[i].probeTxGas));
        }

        console.log("");
        console.log("TABLE 2. eval of a REF chain (each circuit REFs the one before, 1 in, 1 out), called from EvalProbe");
        console.log("  depth | eval gas inside EvalProbe | added by this level | gateCount reported");
        for (uint256 d = 1; d <= MAX_DEPTH; d++) {
            console.log(
                string.concat(
                    _pad(vm.toString(d), 7),
                    " | ",
                    _pad(vm.toString(refs[d].evalGas), 25),
                    " | ",
                    _pad(vm.toString(refs[d].evalGas - refs[d - 1].evalGas), 19),
                    " | ",
                    vm.toString(refs[d].gateCount)
                )
            );
        }
        console.log(string.concat("  depth 0 (the plain NOT gate it all wraps): ", vm.toString(refs[0].evalGas)));

        console.log("");
        console.log("TABLE 3. tapeout of a chain of NAND gates (a learner's whole transaction, after refunds)");
        console.log("  gates | netlist bytes | tapeout tx gas");
        for (uint256 i = 0; i < SIZES; i++) {
            console.log(_row3(gates[i], chain[i].netlistBytes, chain[i].tapeoutTxGas));
        }
        console.log(string.concat("  a REF-only netlist (34 bytes, nothing burned): ", vm.toString(refs[1].tapeoutTxGas)));
        console.log(
            string.concat(
                "  the first tapeout on a new processor by a new learner (1 gate, one-time storage setup): ",
                vm.toString(first.tapeoutTxGas)
            )
        );

        uint256 last = SIZES - 1;
        console.log("");
        console.log("TABLE 4. slopes");
        console.log(
            string.concat(
                "  eval gas per gate, 1 to 1024 gates:      ",
                _perUnit(chain[last].evalGas - chain[0].evalGas, gates[last] - gates[0])
            )
        );
        console.log(
            string.concat(
                "  eval gas per gate, 256 to 1024 gates:    ",
                _perUnit(chain[last].evalGas - chain[last - 1].evalGas, gates[last] - gates[last - 1])
            )
        );
        console.log(
            string.concat(
                "  eval gas per REF level, depth 1 to 8:    ",
                _perUnit(refs[MAX_DEPTH].evalGas - refs[1].evalGas, MAX_DEPTH - 1)
            )
        );
        console.log(
            string.concat(
                "  tapeout gas per gate, 1 to 1024 gates:   ",
                _perUnit(chain[last].tapeoutTxGas - chain[0].tapeoutTxGas, gates[last] - gates[0])
            )
        );
        console.log(
            string.concat(
                "  tapeout gas per gate, 256 to 1024 gates: ",
                _perUnit(chain[last].tapeoutTxGas - chain[last - 1].tapeoutTxGas, gates[last] - gates[last - 1])
            )
        );

        for (uint256 i = 1; i < SIZES; i++) {
            assertGt(chain[i].evalGas, chain[i - 1].evalGas, "eval gas grows with gates");
        }
        for (uint256 d = 1; d <= MAX_DEPTH; d++) {
            assertGt(refs[d].evalGas, refs[d - 1].evalGas, "eval gas grows with REF depth");
        }
    }

    /// What reuse costs to run. One circuit holds `count` REF records in a row, each feeding the next,
    /// all pointing at one sub-chip of `sub` inverters; beside it, the same logic with every gate inlined.
    /// A curriculum that reuses small chips many times pays the left column on every graded test.
    function test_PrintReuseTable() public {
        uint256[2] memory subs = [uint256(1), 9];
        uint256[5] memory counts = [uint256(1), 4, 16, 64, 256];

        console.log("");
        console.log("TABLE 5. eval of one circuit made of REF records to a sub-chip, against the same gates inlined");
        console.log("  sub gates | REF records | gateCount | eval gas via REF | eval gas inlined | extra per REF");
        for (uint256 s = 0; s < subs.length; s++) {
            Run memory sub = _tapeOut(_nandChain(subs[s]), subs[s]);
            for (uint256 i = 0; i < counts.length; i++) {
                uint256 total = subs[s] * counts[i];
                bytes memory expected = total % 2 == 1 ? bytes(hex"01") : bytes(hex"00");

                Run memory viaRef = _tapeOut(_refRow(sub.id, counts[i]), 0);
                _evalFromProbe(viaRef, expected);
                Run memory flat = _tapeOut(_nandChain(total), total);
                _evalFromProbe(flat, expected);

                assertEq(viaRef.gateCount, total, "gateCount counts gates through REF");
                assertGt(viaRef.evalGas, flat.evalGas, "reuse costs more to run than inlining");
                console.log(
                    string.concat(
                        _pad(vm.toString(subs[s]), 11),
                        " | ",
                        _pad(vm.toString(counts[i]), 11),
                        " | ",
                        _pad(vm.toString(uint256(viaRef.gateCount)), 9),
                        " | ",
                        _pad(vm.toString(viaRef.evalGas), 16),
                        " | ",
                        _pad(vm.toString(flat.evalGas), 16),
                        " | ",
                        vm.toString((viaRef.evalGas - flat.evalGas) / counts[i])
                    )
                );
            }
        }
    }

    /// `count` REF records to the same one-input, one-output circuit, wired in a row: record k reads
    /// signal 2 + k, which is the circuit's input for k = 0 and the previous record's output after that.
    function _refRow(uint256 targetId, uint256 count) internal view returns (bytes memory nl) {
        for (uint256 k = 0; k < count; k++) {
            nl = abi.encodePacked(nl, bytes1(0x02), address(circuits), uint64(targetId), uint8(1), uint8(1), uint24(k + 2));
        }
    }

    /// Gate k reads signal 2 + k: the input when k is 0, otherwise the previous gate's output, so the
    /// chain is n inverters in a row and the last gate's output is the circuit's one output.
    function _nandChain(uint256 n) internal pure returns (bytes memory nl) {
        nl = new bytes(7 * n);
        for (uint256 k = 0; k < n; k++) {
            uint256 src = k + 2;
            uint256 p = 7 * k;
            bytes3 s = bytes3(uint24(src));
            nl[p + 1] = s[0];
            nl[p + 2] = s[1];
            nl[p + 3] = s[2];
            nl[p + 4] = s[0];
            nl[p + 5] = s[1];
            nl[p + 6] = s[2];
        }
    }

    /// One REF record (TAP-02 section 2): opcode 0x02, processor, id as u64, 1 input, 1 output, and the
    /// input wired to signal 2, the circuit's only input. Its output is signal 3, the circuit's output.
    function _refRecord(uint256 targetId) internal view returns (bytes memory) {
        return abi.encodePacked(bytes1(0x02), address(circuits), uint64(targetId), uint8(1), uint8(1), uint24(2));
    }

    function _tapeOut(bytes memory nl, uint256 nands) internal returns (Run memory r) {
        if (nands > 0) _buyParts(learner, parts, nand, nands);
        vm.prank(learner);
        r.id = circuits.tapeout{value: fee}(nl, 1, 1);
        r.tapeoutTxGas = _lastTxGas();
        r.netlistBytes = nl.length;
        (,,, r.gateCount) = circuits.circuitInfo(r.id);
        assertEq(parts.balanceOf(learner, nand), 0, "every part bought was burned");
    }

    function _evalFromProbe(Run memory r, bytes memory expected) internal {
        vm.recordLogs();
        probe.evalAndCheck(circuits, r.id, hex"00", expected);
        r.probeTxGas = _lastTxGas();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 1, "one Evaluated event");
        (,, r.evalGas) = abi.decode(logs[0].data, (bytes, bytes, uint256));
    }

    /// What the receipt would show: forge's isolated gas total includes the base and calldata cost but is
    /// counted before refunds, and a transaction gets back at most a fifth of its gas (EIP-3529).
    function _lastTxGas() internal view returns (uint256) {
        Vm.Gas memory g = vm.lastFrameGas();
        uint256 used = g.gasTotalUsed;
        uint256 refund = g.gasRefunded > 0 ? uint256(int256(g.gasRefunded)) : 0;
        uint256 cap = used / 5;
        return used - (refund < cap ? refund : cap);
    }

    function _row3(uint256 a, uint256 b, uint256 c) internal pure returns (string memory) {
        return string.concat(_pad(vm.toString(a), 7), " | ", _pad(vm.toString(b), 25), " | ", vm.toString(c));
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

    function _perUnit(uint256 total, uint256 units) internal pure returns (string memory) {
        uint256 tenths = (total * 10) / units;
        return string.concat(vm.toString(tenths / 10), ".", vm.toString(tenths % 10));
    }
}
