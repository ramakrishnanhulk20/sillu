// Not covered here: the treasury's money paths (SilluTreasury.fork.t.sol), gas numbers (Measure.fork.t.sol), circuits with LATCH or REF, and any check of who wrote a circuit, which EvalProbe does not attempt.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Vm} from "forge-std/Test.sol";
import {SilluFixture} from "./SilluFixture.sol";
import {SilluTreasury} from "../src/SilluTreasury.sol";
import {EvalProbe} from "../src/EvalProbe.sol";
import {ICircuits, ITransistors} from "../src/interfaces/ITapeOut.sol";

contract EvalProbeForkTest is SilluFixture {
    address internal learner = makeAddr("learner");

    ICircuits internal circuits;
    ITransistors internal parts;
    EvalProbe internal probe;
    uint256 internal fee;

    function setUp() public {
        _fork();
        SilluTreasury treasury = _deployTreasury(makeAddr("payout"));
        circuits = treasury.circuits();
        parts = treasury.transistors();
        probe = new EvalProbe();
        fee = circuits.TAPEOUT_FEE();

        _buyParts(learner, parts, parts.NAND(), 1);
        vm.deal(learner, 2 * fee);
    }

    function _tapeOutNotGate() internal returns (uint256 id) {
        vm.prank(learner);
        id = circuits.tapeout{value: fee}(NOT_GATE, 1, 1);
    }

    function test_Tapeout_NotGateMintsCircuitToLearner() public {
        uint256 expectedId = circuits.nextId() + 1;

        vm.expectEmit(true, true, false, true, address(circuits));
        emit ICircuits.TapedOut(expectedId, learner, 1, 0);
        uint256 id = _tapeOutNotGate();

        assertEq(id, expectedId, "id is ++nextId");
        assertEq(id, circuits.nextId(), "nextId is the last id issued");
        assertEq(circuits.ownerOf(id), learner, "learner owns the circuit");
        assertEq(circuits.netlist(id), NOT_GATE, "netlist stored as sent");
        (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount) = circuits.circuitInfo(id);
        assertEq(nIn, 1);
        assertEq(nOut, 1);
        assertEq(nState, 0);
        assertEq(gateCount, 1);
        assertEq(parts.balanceOf(learner, parts.NAND()), 0, "the one NAND part was burned");
    }

    function test_Eval_NotGateInvertsItsInput() public {
        uint256 id = _tapeOutNotGate();

        assertEq(circuits.eval(id, hex"00"), hex"01");
        assertEq(circuits.eval(id, hex"01"), hex"00");
    }

    function test_EvalAndCheck_RunsTheChipAndEmitsEvaluated() public {
        uint256 id = _tapeOutNotGate();

        vm.recordLogs();
        bytes memory outputs = probe.evalAndCheck(circuits, id, hex"00", hex"01");
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(outputs, hex"01", "returned outputs");
        assertEq(logs.length, 1, "one event");
        assertEq(logs[0].emitter, address(probe));
        assertEq(logs[0].topics[0], EvalProbe.Evaluated.selector);
        assertEq(logs[0].topics[1], bytes32(uint256(uint160(address(circuits)))), "event circuits");
        assertEq(logs[0].topics[2], bytes32(id), "event circuit id");
        (bytes memory inputs, bytes memory evOutputs, uint256 gasUsed) = abi.decode(logs[0].data, (bytes, bytes, uint256));
        assertEq(inputs, hex"00", "event inputs");
        assertEq(evOutputs, hex"01", "event outputs");
        assertGt(gasUsed, 0, "event gas");
    }

    function test_EvalAndCheck_RevertsOnWrongExpectedOutput() public {
        uint256 id = _tapeOutNotGate();

        vm.expectRevert(abi.encodeWithSelector(EvalProbe.OutputMismatch.selector, hex"00", hex"01"));
        probe.evalAndCheck(circuits, id, hex"00", hex"00");
    }

    function test_Tapeout_RevertsOnWrongFee() public {
        vm.prank(learner);
        vm.expectRevert(bytes("tapeout fee"));
        circuits.tapeout{value: fee - 1}(NOT_GATE, 1, 1);

        vm.prank(learner);
        vm.expectRevert(bytes("tapeout fee"));
        circuits.tapeout{value: fee + 1}(NOT_GATE, 1, 1);
    }

    function test_Tapeout_RevertsWithoutParts() public {
        address empty = makeAddr("empty");
        vm.deal(empty, fee);
        vm.prank(empty);
        vm.expectRevert();
        circuits.tapeout{value: fee}(NOT_GATE, 1, 1);
    }
}
