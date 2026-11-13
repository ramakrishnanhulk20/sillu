// Not covered here: any Sillu contract. This file pins how TapeOut's own factory and parts contracts behave on X Layer since their 8 November 2026 upgrade, because their source is not published. If TapeOut changes them again, these tests fail first and say what moved. It does not cover the factory owner's powers (fees can move within the factory's caps at any time).
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SilluFixture} from "./SilluFixture.sol";
import {ICircuitFactory, ICircuits, ITransistors} from "../src/interfaces/ITapeOut.sol";

contract BuysPartsWithoutReceiverHook {
    function buy(IERC20 bem, ITransistors parts, uint256 cost) external {
        bem.approve(address(parts), cost);
        parts.mint(0, 1);
    }
}

contract TapeOutUpstreamForkTest is SilluFixture {
    address internal maker = makeAddr("maker");
    address internal learner = makeAddr("learner");

    function setUp() public {
        _fork();
        deal(address(bem), maker, 10e8);
        vm.deal(maker, 1 ether);
        vm.deal(learner, 1 ether);
    }

    function _create(uint256 supply, uint256 mintPrice) internal returns (ITransistors t, ICircuits c) {
        vm.startPrank(maker);
        bem.approve(address(FACTORY), FACTORY.deployFee());
        (address ta, address ca) = FACTORY.createCPU("Probe", "PRB", "probe", supply, mintPrice);
        vm.stopPrank();
        t = ITransistors(ta);
        c = ICircuits(ca);
    }

    function test_Fees_AreTheOnesTheSlicePlansFor() public view {
        assertEq(FACTORY.deployFee(), 10_000_000, "deploy fee is no longer 0.1 BEM");
        assertEq(FACTORY.protocolFee(), 1_000_000, "protocol fee is no longer 0.01 BEM");
    }

    function test_CreateCPU_TakesExactlyTheDeployFeeInBemAndKeepsNoneInTheFactory() public {
        uint256 fee = FACTORY.deployFee();
        uint256 makerBefore = bem.balanceOf(maker);
        uint256 factoryBefore = bem.balanceOf(address(FACTORY));

        (ITransistors t, ICircuits c) = _create(SUPPLY, MINT_PRICE);

        assertEq(makerBefore - bem.balanceOf(maker), fee, "BEM taken from the creator");
        assertEq(bem.balanceOf(address(FACTORY)), factoryBefore, "factory forwards the fee at once");
        assertTrue(FACTORY.isCPU(address(c)), "registered");
        assertEq(t.creator(), maker, "caller is the creator");
        assertEq(t.BEM(), address(bem), "parts priced in the factory's BEM");
        assertEq(t.mintPrice(), MINT_PRICE, "mint price as asked");
        assertEq(t.supplyCap(), SUPPLY, "a supply of 1e24 is accepted");
        assertEq(t.protocolFee(), FACTORY.protocolFee(), "processor copies the factory's protocol fee");
    }

    function test_CreateCPU_RevertsWithoutAllowance() public {
        vm.prank(maker);
        vm.expectRevert();
        FACTORY.createCPU("Probe", "PRB", "probe", SUPPLY, MINT_PRICE);
    }

    function test_CreateCPU_RefusesNativeCoin() public {
        vm.startPrank(maker);
        bem.approve(address(FACTORY), FACTORY.deployFee());
        (bool ok,) = address(FACTORY).call{value: 1}(
            abi.encodeCall(ICircuitFactory.createCPU, ("Probe", "PRB", "probe", SUPPLY, MINT_PRICE))
        );
        vm.stopPrank();
        assertFalse(ok, "createCPU accepted native coin");
    }

    function test_Mint_TakesPriceTimesAmountPlusOneFeeAndCreditsTheCreator() public {
        (ITransistors t,) = _create(SUPPLY, 50_000);
        uint256 before = bem.balanceOf(learner);

        uint256 cost = _buyParts(learner, t, 0, 5);

        assertEq(cost, 50_000 * 5 + t.protocolFee(), "cost formula");
        assertEq(bem.balanceOf(learner), before, "exactly the cost was taken");
        assertEq(t.balanceOf(learner, 0), 5, "parts delivered");
        assertEq(t.owed(maker), 50_000 * 5, "creator credited the part price");

        uint256 makerBefore = bem.balanceOf(maker);
        vm.prank(maker);
        t.withdraw();
        assertEq(bem.balanceOf(maker) - makerBefore, 50_000 * 5, "creator income is paid in BEM");
    }

    function test_Mint_RevertsWithoutAllowance() public {
        (ITransistors t,) = _create(SUPPLY, MINT_PRICE);
        deal(address(bem), learner, 1e8);
        vm.prank(learner);
        vm.expectRevert();
        t.mint(0, 1);
    }

    function test_Mint_OneFeeHoweverManyParts() public {
        (ITransistors t,) = _create(SUPPLY, MINT_PRICE);
        uint256 cost = _buyParts(learner, t, 0, 1_000_000);
        assertEq(cost, MINT_PRICE * 1_000_000 + t.protocolFee(), "one protocol fee for a million parts");
    }

    function test_Mint_NeedsTheReceiverHookOnAContractBuyer() public {
        (ITransistors t,) = _create(SUPPLY, MINT_PRICE);
        BuysPartsWithoutReceiverHook buyer = new BuysPartsWithoutReceiverHook();
        uint256 cost = MINT_PRICE + t.protocolFee();
        deal(address(bem), address(buyer), cost);

        vm.expectRevert();
        buyer.buy(bem, t, cost);
    }

    function test_Tapeout_StillChargesTheNativeFeeAndBurnsParts() public {
        (ITransistors t, ICircuits c) = _create(SUPPLY, MINT_PRICE);
        _buyParts(learner, t, 0, 2);
        uint256 fee = c.TAPEOUT_FEE();
        assertEq(fee, 0.0013 ether, "tape-out fee is no longer 0.0013 OKB in the native coin");

        vm.prank(learner);
        uint256 id = c.tapeout{value: fee}(NOT_GATE, 1, 1);

        assertEq(c.ownerOf(id), learner, "chip minted to the caller");
        assertEq(t.balanceOf(learner, 0), 1, "one NAND burned");
        assertEq(c.eval(id, hex"00"), hex"01", "NOT(0)");
        assertEq(c.eval(id, hex"01"), hex"00", "NOT(1)");
    }
}
