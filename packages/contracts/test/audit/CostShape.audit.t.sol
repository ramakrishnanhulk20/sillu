// Audit probe for G17: does the cold cost of one beat depend on how gates are wired or on the input values,
// beyond the shapes (long chain, all-ones input) that Allowance.fork.t.sol measures?
// Not covered: reuse shapes (see Allowance.fork.t.sol); this varies wiring and data inside one flat chip.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {console} from "forge-std/Test.sol";
import {SilluFixture} from "../SilluFixture.sol";
import {SilluTreasury} from "../../src/SilluTreasury.sol";
import {ICircuits, ITransistors} from "../../src/interfaces/ITapeOut.sol";
import {Netlist} from "../../script/course/Netlist.sol";

contract CostShapeAuditTest is SilluFixture {
    using Netlist for Netlist.Chip;

    ICircuits internal circuits;
    ITransistors internal parts;
    uint256 internal fee;
    address internal maker = makeAddr("maker");

    function setUp() public {
        _fork();
        SilluTreasury t = _deployTreasury(makeAddr("payout"));
        circuits = t.circuits();
        parts = t.transistors();
        fee = circuits.TAPEOUT_FEE();
        vm.deal(maker, 100 ether);
        _buyParts(maker, parts, 0, 10000);
        _buyParts(maker, parts, 1, 10000);
    }

    function _cold(uint256 id, bytes memory inputs) internal returns (uint256 gasUsed) {
        // a fresh snapshot makes every account and slot cold again
        uint256 snap = vm.snapshotState();
        uint256 g = gasleft();
        (bool ok,) = address(circuits).staticcall(abi.encodeCall(ICircuits.eval, (id, inputs)));
        gasUsed = g - gasleft();
        require(ok, "eval reverted");
        vm.revertToState(snap);
    }

    function _random(uint32 nIn, uint256 gates, uint256 seed, uint256 style) internal view returns (Netlist.Chip memory c) {
        c = Netlist.start(nIn);
        uint24 base = c.next;
        for (uint256 i = 0; i < gates; ++i) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            uint24 n = c.next;
            uint24 a;
            uint24 b;
            if (style == 0) {
                a = uint24(r % n);
                b = uint24((r >> 64) % n);
            } else if (style == 1) {
                a = n - 1;
                b = uint24((r >> 64) % n);
            } else if (style == 2) {
                a = 0;
                b = 1;
            } else {
                a = uint24(2 + (r % nIn));
                b = n - 1;
            }
            c.nand(a, b);
        }
        base;
    }

    function test_Cost_WiringAndData() public {
        uint256 worst;
        for (uint256 style = 0; style < 4; ++style) {
            for (uint256 seed = 1; seed <= 3; ++seed) {
                Netlist.Chip memory c = _random(8, 192, seed, style);
                vm.prank(maker);
                uint256 id = circuits.tapeout{value: fee}(c.nl, 8, 1);
                uint256 g0 = _cold(id, hex"00");
                uint256 g1 = _cold(id, hex"ff");
                uint256 g2 = _cold(id, hex"a5");
                uint256 m = g0 > g1 ? g0 : g1;
                m = m > g2 ? m : g2;
                console.log(style, seed);
                console.log(g0, g1, g2);
                if (m > worst) worst = m;
            }
        }
        console.log("worst cold beat for 192 gates", worst, "per gate incl fixed", worst / 192);
        console.log("chain model", uint256(16700 + 2310 * 192));
    }
}
