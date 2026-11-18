// Audit probe: how TapeOut counts gates and memory through reuse, and what it accepts in a REF record that the
// Fab and Grader read with NetlistReader. Taped out straight on a Sillu-terms processor on a fork.
// Not covered: anything on the live Fab; these are facts about TapeOut that the Grader's limits rest on.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {console} from "forge-std/Test.sol";
import {SilluFixture} from "../SilluFixture.sol";
import {SilluTreasury} from "../../src/SilluTreasury.sol";
import {ICircuits, ITransistors} from "../../src/interfaces/ITapeOut.sol";
import {Netlist} from "../../script/course/Netlist.sol";
import {NetlistReader} from "../../src/NetlistReader.sol";

contract ReaderHarness2 {
    function count(bytes calldata nl) external pure returns (uint256, uint256, uint256) {
        return NetlistReader.count(nl);
    }
}

contract TapeOutProbeAuditTest is SilluFixture {
    using Netlist for Netlist.Chip;

    ICircuits internal circuits;
    ITransistors internal parts;
    uint256 internal fee;
    address internal maker = makeAddr("maker");
    ReaderHarness2 internal reader;

    function setUp() public {
        _fork();
        SilluTreasury t = _deployTreasury(makeAddr("payout"));
        circuits = t.circuits();
        parts = t.transistors();
        fee = circuits.TAPEOUT_FEE();
        vm.deal(maker, 100 ether);
        reader = new ReaderHarness2();
        _buyParts(maker, parts, 0, 5000);
        _buyParts(maker, parts, 1, 5000);
    }

    function _tape(Netlist.Chip memory c, uint32 nOut) internal returns (uint256 id) {
        vm.prank(maker);
        id = circuits.tapeout{value: fee}(c.nl, c.nIn, nOut);
    }

    function _tryTape(bytes memory nl, uint32 nIn, uint32 nOut) internal returns (bool ok, uint256 id) {
        vm.prank(maker);
        try circuits.tapeout{value: fee}(nl, nIn, nOut) returns (uint256 i) {
            return (true, i);
        } catch {
            return (false, 0);
        }
    }

    function test_Probe_GatesAndMemoryAreCountedPerUse() public {
        Netlist.Chip memory x = Netlist.start(1);
        x.inv(x.pin(0));
        uint256 xid = _tape(x, 1);
        (,,, uint32 g1) = circuits.circuitInfo(xid);

        Netlist.Chip memory y = Netlist.start(1);
        uint24 s = y.pin(0);
        for (uint256 i = 0; i < 5; ++i) {
            uint24[] memory ins = new uint24[](1);
            ins[0] = s;
            s = y.ref(address(circuits), xid, ins, 1);
        }
        uint256 yid = _tape(y, 1);
        (,,, uint32 g5) = circuits.circuitInfo(yid);
        console.log("gates of x", g1, "gates of y (x five times)", g5);
        assertEq(g5, 5 * g1, "gates are counted once per use");

        Netlist.Chip memory m = Netlist.start(1);
        (uint24 q, uint256 pos) = m.latch();
        m.drive(pos, m.pin(0));
        uint256 mid = _tape(m, 1);
        q;
        Netlist.Chip memory z = Netlist.start(1);
        uint24 t = z.pin(0);
        for (uint256 i = 0; i < 4; ++i) {
            uint24[] memory ins = new uint24[](1);
            ins[0] = t;
            t = z.ref(address(circuits), mid, ins, 1);
        }
        uint256 zid = _tape(z, 1);
        (,, uint32 st,) = circuits.circuitInfo(zid);
        assertEq(st, 4, "memory bits are counted once per use");
    }

    /// Does TapeOut take a REF whose declared output count is not the reused chip's, or a processor field it
    /// should not? Whatever it takes, the Grader must either refuse it (fail closed) or read it the same way.
    function test_Probe_OddRefRecords() public {
        Netlist.Chip memory x = Netlist.start(2);
        x.nand(x.pin(0), x.pin(1));
        x.nand(x.pin(0), x.pin(1));
        uint256 xid = _tape(x, 2);

        uint24[] memory ins = new uint24[](2);
        ins[0] = 2;
        ins[1] = 3;

        // output count 1 where the chip has 2
        Netlist.Chip memory a = Netlist.start(2);
        a.ref(address(circuits), xid, ins, 1);
        (bool okFewer,) = _tryTape(a.nl, 2, 1);
        // output count 3
        Netlist.Chip memory b = Netlist.start(2);
        b.ref(address(circuits), xid, ins, 3);
        (bool okMore,) = _tryTape(b.nl, 2, 3);
        // processor zero
        Netlist.Chip memory c = Netlist.start(2);
        c.ref(address(0), xid, ins, 2);
        (bool okZero,) = _tryTape(c.nl, 2, 2);
        // one input where the chip takes two
        uint24[] memory one = new uint24[](1);
        one[0] = 2;
        Netlist.Chip memory d = Netlist.start(2);
        d.ref(address(circuits), xid, one, 2);
        (bool okOne,) = _tryTape(d.nl, 2, 2);
        // a circuit id that does not exist yet
        Netlist.Chip memory e = Netlist.start(2);
        e.ref(address(circuits), xid + 1000, ins, 2);
        (bool okFuture,) = _tryTape(e.nl, 2, 2);
        // trailing byte
        (bool okTrail,) = _tryTape(abi.encodePacked(x.nl, bytes1(0x00)), 2, 2);
        console.log("TapeOut accepts: fewer outs / more outs / processor zero / fewer ins / future id / trailing byte");
        console.log(okFewer, okMore, okZero);
        console.log(okOne, okFuture, okTrail);
    }
}
