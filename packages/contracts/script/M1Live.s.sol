// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SilluTreasury} from "../src/SilluTreasury.sol";
import {EvalProbe} from "../src/EvalProbe.sol";
import {ICircuitFactory, ICircuits, ITransistors} from "../src/interfaces/ITapeOut.sol";

/// @title M1Live
/// @notice One run of the core slice: create the Sillu processor through SilluTreasury, buy one NAND part,
///         tape out a NOT gate, run it from a contract, and send the part income to the payout address.
/// @dev Reads PRIVATE_KEY and PAYOUT_ADDRESS from the environment. The sender needs BEM for the deploy fee,
///      one part and one protocol fee, and the native coin for one tape-out fee and gas. It checks both
///      before sending anything, so a short wallet fails with a clear message and spends nothing.
contract M1Live is Script {
    ICircuitFactory internal constant FACTORY = ICircuitFactory(0x1f09DAeFA827f02CBb40967cc91b259763760761);
    /// One base unit per part and a supply far above all BEM in existence: see SilluTreasury for why
    /// the price cannot be zero.
    uint256 internal constant SUPPLY = 1e24;
    uint256 internal constant MINT_PRICE = 1;
    /// The tape-out fee is read from the processor once it exists; this is only the pre-flight estimate.
    uint256 internal constant EXPECTED_TAPEOUT_FEE = 0.0013 ether;
    /// Headroom for gas across the nine transactions. They use about 3.1M gas, which is 0.00006 OKB at
    /// X Layer's 0.02 gwei, and X Layer charges no L1 data fee today, so this is about five times the need.
    uint256 internal constant GAS_RESERVE = 0.0003 ether;
    bytes internal constant NOT_GATE = hex"00000002000002";
    string internal constant STORY =
        "Sillu: learn chip design by taping out real chips on X Layer. Every lesson is a circuit you design, and anyone can run it.";

    error NotEnoughBem(uint256 have, uint256 need);
    error NotEnoughNativeCoin(uint256 have, uint256 need);

    IERC20 internal bem;
    SilluTreasury internal treasury;
    ITransistors internal parts;
    ICircuits internal circuits;
    EvalProbe internal probe;

    /// @notice Runs the slice end to end and logs every address and the circuit id.
    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address payout = vm.envAddress("PAYOUT_ADDRESS");
        address sender = vm.addr(pk);
        bem = IERC20(FACTORY.bem());
        _preflight(sender, payout);

        vm.startBroadcast(pk);
        _createProcessor(payout);
        uint256 circuitId = _tapeOutNotGate();
        probe = new EvalProbe();
        bytes memory outputs = probe.evalAndCheck(circuits, circuitId, hex"00", hex"01");
        uint256 payoutBefore = bem.balanceOf(payout);
        uint256 forwarded = treasury.withdrawIncome();
        vm.stopBroadcast();

        console.log("treasury        ", address(treasury));
        console.log("circuits        ", address(circuits));
        console.log("transistors     ", address(parts));
        console.log("creator         ", parts.creator());
        console.log("isCPU(circuits) ", FACTORY.isCPU(address(circuits)));
        console.log("part price (BEM base units)", parts.mintPrice());
        console.log("supply cap      ", parts.supplyCap());
        console.log("circuit id      ", circuitId);
        console.log("nextId          ", circuits.nextId());
        console.log("owner of circuit", circuits.ownerOf(circuitId));
        console.log("eval probe      ", address(probe));
        console.log("eval(id, 0x00) =", vm.toString(outputs));
        console.log("income forwarded (BEM base units)", forwarded);
        console.log("payout gained   (BEM base units)", bem.balanceOf(payout) - payoutBefore);
    }

    function _preflight(address sender, address payout) internal view {
        uint256 bemNeeded = FACTORY.deployFee() + MINT_PRICE + FACTORY.protocolFee();
        uint256 nativeNeeded = EXPECTED_TAPEOUT_FEE + GAS_RESERVE;
        console.log("chain id        ", block.chainid);
        console.log("sender          ", sender);
        console.log("payout          ", payout);
        console.log("BEM needed / held (base units)", bemNeeded, bem.balanceOf(sender));
        console.log("native coin needed / held (wei)", nativeNeeded, sender.balance);
        if (bem.balanceOf(sender) < bemNeeded) revert NotEnoughBem(bem.balanceOf(sender), bemNeeded);
        if (sender.balance < nativeNeeded) revert NotEnoughNativeCoin(sender.balance, nativeNeeded);
    }

    function _createProcessor(address payout) internal {
        treasury = new SilluTreasury(FACTORY, payout, "Sillu", "SILLU", STORY, SUPPLY, MINT_PRICE);
        bem.approve(address(treasury), FACTORY.deployFee());
        treasury.createProcessor();
        parts = treasury.transistors();
        circuits = treasury.circuits();
    }

    function _tapeOutNotGate() internal returns (uint256 circuitId) {
        bem.approve(address(parts), MINT_PRICE + parts.protocolFee());
        parts.mint(parts.NAND(), 1);
        circuitId = circuits.tapeout{value: circuits.TAPEOUT_FEE()}(NOT_GATE, 1, 1);
    }
}
