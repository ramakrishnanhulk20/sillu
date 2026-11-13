// Not covered here: running circuits (EvalProbe.fork.t.sol), gas numbers (Measure.fork.t.sol), a live-network deploy, a BEM token that changes its own rules (its owner is TapeOut's multisig), and OKB forced in without a call, which no contract can refuse and this one cannot send on.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Vm} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SilluFixture} from "./SilluFixture.sol";
import {SilluTreasury} from "../src/SilluTreasury.sol";
import {ICircuitFactory, ICircuits, ITransistors} from "../src/interfaces/ITapeOut.sol";

contract StrayToken is ERC20 {
    constructor() ERC20("Stray", "STRAY") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

contract SilluTreasuryForkTest is SilluFixture {
    address internal payout = makeAddr("payout");
    address internal learner = makeAddr("learner");
    address internal stranger = makeAddr("stranger");

    SilluTreasury internal treasury;
    ITransistors internal parts;
    ICircuits internal circuits;
    uint256 internal nand;

    function setUp() public {
        _fork();
        treasury = _deployTreasury(payout);
        parts = treasury.transistors();
        circuits = treasury.circuits();
        nand = parts.NAND();
    }

    function test_Constructor_StoresTheTermsAndCreatesNothing() public {
        uint256 cpusBefore = FACTORY.cpuCount();

        SilluTreasury t = new SilluTreasury(FACTORY, payout, "Sillu", "SILLU", "a story", SUPPLY, MINT_PRICE);

        assertEq(address(t.factory()), address(FACTORY), "factory");
        assertEq(address(t.bem()), address(bem), "bem");
        assertEq(t.payout(), payout, "payout");
        assertEq(t.supply(), SUPPLY, "supply");
        assertEq(t.mintPrice(), MINT_PRICE, "mintPrice");
        assertEq(t.name(), "Sillu", "name");
        assertEq(t.symbol(), "SILLU", "symbol");
        assertEq(t.story(), "a story", "story");
        assertEq(address(t.transistors()), address(0), "no parts contract yet");
        assertEq(address(t.circuits()), address(0), "no circuits contract yet");
        assertEq(FACTORY.cpuCount(), cpusBefore, "no processor was created");
    }

    function test_Constructor_RevertsOnZeroFactory() public {
        vm.expectRevert(SilluTreasury.ZeroAddress.selector);
        new SilluTreasury(ICircuitFactory(address(0)), payout, "Sillu", "SILLU", "test", SUPPLY, MINT_PRICE);
    }

    function test_Constructor_RevertsOnZeroPayout() public {
        vm.expectRevert(SilluTreasury.ZeroAddress.selector);
        new SilluTreasury(FACTORY, address(0), "Sillu", "SILLU", "test", SUPPLY, MINT_PRICE);
    }

    function test_Constructor_RevertsOnZeroMintPrice() public {
        vm.expectRevert(SilluTreasury.ZeroMintPrice.selector);
        new SilluTreasury(FACTORY, payout, "Sillu", "SILLU", "test", SUPPLY, 0);
    }

    function test_CreateProcessor_CreatesRegisteredProcessorWithTreasuryAsCreator() public {
        SilluTreasury t = _newTreasury(payout, SUPPLY, MINT_PRICE);
        uint256 cpusBefore = FACTORY.cpuCount();
        uint256 fee = FACTORY.deployFee();
        deal(address(bem), address(this), fee);
        bem.approve(address(t), fee);

        vm.recordLogs();
        t.createProcessor();
        Vm.Log[] memory logs = vm.getRecordedLogs();

        ITransistors p = t.transistors();
        ICircuits c = t.circuits();
        assertTrue(FACTORY.isCPU(address(c)), "isCPU");
        assertEq(FACTORY.cpuCount(), cpusBefore + 1, "cpuCount");
        assertEq(FACTORY.cpuAt(cpusBefore), address(c), "cpuAt");
        assertEq(p.creator(), address(t), "creator");
        assertEq(p.circuits(), address(c), "parts paired with circuits");
        assertEq(c.transistors(), address(p), "circuits paired with parts");
        assertEq(p.BEM(), address(bem), "parts priced in BEM");
        assertEq(p.mintPrice(), MINT_PRICE, "mintPrice");
        assertEq(p.supplyCap(), SUPPLY, "supplyCap");
        assertEq(p.minted(), 0, "minted");
        assertEq(bem.balanceOf(address(this)), 0, "caller paid exactly the deploy fee");
        assertEq(bem.balanceOf(address(t)), 0, "treasury keeps no BEM");
        assertEq(bem.allowance(address(t), address(FACTORY)), 0, "no allowance left for the factory");
        assertEq(bem.allowance(address(this), address(t)), 0, "caller's allowance fully used");

        uint256 seen;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].emitter == address(t) && logs[i].topics[0] == SilluTreasury.ProcessorCreated.selector) {
                assertEq(logs[i].topics[1], bytes32(uint256(uint160(address(c)))), "event circuits");
                assertEq(logs[i].topics[2], bytes32(uint256(uint160(address(p)))), "event transistors");
                assertEq(logs[i].data, abi.encode(SUPPLY, MINT_PRICE), "event supply and price");
                seen++;
            }
            if (logs[i].emitter == address(FACTORY) && logs[i].topics[0] == ICircuitFactory.CPUCreated.selector) {
                assertEq(logs[i].topics[3], bytes32(uint256(uint160(address(t)))), "factory records treasury as creator");
            }
        }
        assertEq(seen, 1, "ProcessorCreated emitted once");
    }

    function test_CreateProcessor_RevertsOnSecondCall() public {
        uint256 fee = FACTORY.deployFee();
        deal(address(bem), address(this), fee);
        bem.approve(address(treasury), fee);

        vm.expectRevert(SilluTreasury.ProcessorAlreadyCreated.selector);
        treasury.createProcessor();
        assertEq(bem.balanceOf(address(this)), fee, "no fee was taken");
    }

    function test_CreateProcessor_FailsCleanlyWithoutAllowanceAndCanBeRetried() public {
        SilluTreasury t = _newTreasury(payout, SUPPLY, MINT_PRICE);
        uint256 fee = FACTORY.deployFee();
        deal(address(bem), address(this), fee);

        vm.expectRevert();
        t.createProcessor();
        assertEq(address(t.circuits()), address(0), "still no processor");
        assertEq(bem.balanceOf(address(this)), fee, "nothing was taken");

        bem.approve(address(t), fee);
        t.createProcessor();
        assertTrue(FACTORY.isCPU(address(t.circuits())), "created on the retry");
    }

    function test_CreateProcessor_RevertsWithoutEnoughBem() public {
        SilluTreasury t = _newTreasury(payout, SUPPLY, MINT_PRICE);
        uint256 fee = FACTORY.deployFee();
        deal(address(bem), address(this), fee - 1);
        bem.approve(address(t), fee);

        vm.expectRevert();
        t.createProcessor();
        assertEq(address(t.circuits()), address(0), "still no processor");
    }

    /// Whoever pays cannot change the terms or become the creator.
    function test_CreateProcessor_AnyoneCanPayAndGainsNothing() public {
        SilluTreasury t = _newTreasury(payout, SUPPLY, MINT_PRICE);
        uint256 fee = FACTORY.deployFee();
        deal(address(bem), stranger, fee);
        vm.startPrank(stranger);
        bem.approve(address(t), fee);
        t.createProcessor();
        vm.stopPrank();

        ITransistors p = t.transistors();
        assertEq(p.creator(), address(t), "the treasury is the creator, not the payer");
        assertEq(p.mintPrice(), MINT_PRICE, "terms fixed at deploy");
        assertEq(p.supplyCap(), SUPPLY, "terms fixed at deploy");
        assertEq(bem.balanceOf(stranger), 0, "the payer paid the fee");
        assertEq(p.owed(stranger), 0, "the payer is owed nothing");
    }

    function test_WithdrawIncome_RevertsBeforeTheProcessorExists() public {
        SilluTreasury t = _newTreasury(payout, SUPPLY, MINT_PRICE);
        vm.expectRevert(SilluTreasury.ProcessorNotCreated.selector);
        t.withdrawIncome();
    }

    function test_Mint_CreditsPriceTimesAmountToTreasury() public {
        uint256 before = bem.balanceOf(learner);
        uint256 cost = _buyParts(learner, parts, nand, 5);

        assertEq(cost, MINT_PRICE * 5 + parts.protocolFee(), "cost is price per part plus one protocol fee");
        assertEq(parts.owed(address(treasury)), MINT_PRICE * 5, "treasury credited the part price");
        assertEq(parts.balanceOf(learner, nand), 5, "learner holds the parts");
        assertEq(bem.balanceOf(learner), before, "learner paid exactly the cost and nothing more");
    }

    function test_WithdrawIncome_ForwardsExactlyTheIncomeToPayout() public {
        _buyParts(learner, parts, nand, 7);
        uint256 payoutBefore = bem.balanceOf(payout);

        vm.expectEmit(true, false, false, true, address(treasury));
        emit SilluTreasury.IncomeForwarded(payout, MINT_PRICE * 7);
        vm.prank(stranger);
        uint256 sent = treasury.withdrawIncome();

        assertEq(sent, MINT_PRICE * 7, "return value");
        assertEq(bem.balanceOf(payout) - payoutBefore, MINT_PRICE * 7, "payout received exactly the income");
        assertEq(parts.owed(address(treasury)), 0, "processor ledger emptied");
        assertEq(bem.balanceOf(address(treasury)), 0, "treasury keeps nothing");
        assertEq(bem.balanceOf(stranger), 0, "the caller gains nothing");
    }

    function test_WithdrawIncome_RevertsWhenThereIsNothing() public {
        vm.expectRevert(SilluTreasury.NothingToForward.selector);
        treasury.withdrawIncome();
    }

    function test_WithdrawIncome_RevertsWhenCalledAgain() public {
        _buyParts(learner, parts, nand, 1);
        treasury.withdrawIncome();

        vm.expectRevert(SilluTreasury.NothingToForward.selector);
        treasury.withdrawIncome();
    }

    function test_WithdrawIncome_AlsoForwardsBemSentHereDirectly() public {
        _buyParts(learner, parts, nand, 3);
        deal(address(bem), stranger, 1e8);
        vm.prank(stranger);
        bem.transfer(address(treasury), 1e8);
        uint256 payoutBefore = bem.balanceOf(payout);

        uint256 sent = treasury.withdrawIncome();

        assertEq(sent, 1e8 + MINT_PRICE * 3, "income plus the stray BEM");
        assertEq(bem.balanceOf(payout) - payoutBefore, sent, "all of it reached payout");
    }

    function test_Rescue_SendsAnyTokenToPayoutOnly() public {
        StrayToken stray = new StrayToken();
        stray.mint(address(treasury), 123);

        vm.expectEmit(true, true, false, true, address(treasury));
        emit SilluTreasury.Rescued(address(stray), payout, 123);
        vm.prank(stranger);
        uint256 sent = treasury.rescue(IERC20(address(stray)));

        assertEq(sent, 123, "return value");
        assertEq(stray.balanceOf(payout), 123, "payout received the stray token");
        assertEq(stray.balanceOf(stranger), 0, "the caller gains nothing");

        vm.expectRevert(SilluTreasury.NothingToForward.selector);
        treasury.rescue(IERC20(address(stray)));
    }

    function testFuzz_NativeCoinIsRefused(address sender, uint96 amount) public {
        assumeNotForgeAddress(sender);
        vm.deal(sender, amount);
        uint256 held = address(treasury).balance;

        vm.prank(sender);
        (bool ok,) = address(treasury).call{value: amount}("");

        assertFalse(ok, "native coin accepted");
        assertEq(address(treasury).balance, held, "a refused send moved the treasury's balance");
    }

    function testFuzz_WithdrawIncome_ForwardsPriceTimesPartsSold(uint256 amount) public {
        amount = bound(amount, 1, 1e12);
        _buyParts(learner, parts, nand, amount);
        uint256 payoutBefore = bem.balanceOf(payout);

        uint256 sent = treasury.withdrawIncome();

        assertEq(sent, MINT_PRICE * amount, "return value");
        assertEq(bem.balanceOf(payout) - payoutBefore, MINT_PRICE * amount, "payout received the price per part");
        assertEq(bem.balanceOf(address(treasury)), 0, "treasury keeps nothing");
    }

    /// Buying out the Sillu processor's supply would cost more BEM than exists, many times over.
    function test_Supply_CannotBeBoughtOut() public {
        uint256 costToExhaust = MINT_PRICE * SUPPLY;
        assertGt(costToExhaust / 1e6, bem.totalSupply(), "buying out the supply is within reach of real BEM");

        deal(address(bem), stranger, 1_000_000e8);
        vm.startPrank(stranger);
        bem.approve(address(parts), type(uint256).max);
        vm.expectRevert();
        parts.mint(nand, SUPPLY);
        vm.stopPrank();
        assertEq(parts.minted(), 0, "nothing was minted");
    }

    /// The attack the non-zero price exists to stop, carried out on a processor priced at zero: one
    /// purchase, one protocol fee, and nobody can ever buy a part there again.
    function test_ZeroPriceProcessor_IsExhaustedForOneProtocolFee() public {
        uint256 fee = FACTORY.deployFee();
        deal(address(bem), address(this), fee);
        bem.approve(address(FACTORY), fee);
        (address t,) = FACTORY.createCPU("Free", "FREE", "zero price", 1e15, 0);
        ITransistors free = ITransistors(t);

        uint256 protocolFee = free.protocolFee();
        deal(address(bem), stranger, protocolFee);
        vm.startPrank(stranger);
        bem.approve(address(free), protocolFee);
        free.mint(nand, 1e15);
        vm.stopPrank();
        assertEq(free.minted(), free.supplyCap(), "the whole supply went in one purchase");
        assertEq(bem.balanceOf(stranger), 0, "for one protocol fee");

        deal(address(bem), learner, protocolFee);
        vm.startPrank(learner);
        bem.approve(address(free), protocolFee);
        vm.expectRevert();
        free.mint(nand, 1);
        vm.stopPrank();
    }
}
