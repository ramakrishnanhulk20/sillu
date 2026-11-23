/** Two languages for one piece of text. */
export interface Words {
  en: string;
  zh: string;
}

export interface LessonText {
  /** What the chip must do, in one or two sentences. */
  goal: Words;
  /** A nudge toward a design, shown only when the learner asks for it. Never the whole answer. */
  hint: Words;
  /** Short names for the chip's pins, in pin order. They are checked against the lesson's pin counts. */
  ins: string[];
  outs: string[];
}

const bits = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => `${prefix}${1 << i}`);

/**
 * What the site says about each lesson, keyed by the lesson's name on chain. The chain holds a
 * lesson's name, pins, limits and answers; the explanation is ours, and each one was written against
 * the answers stored for that lesson.
 */
export const LESSON_TEXT: Record<string, LessonText> = {
  "NOT gate": {
    goal: { en: "Make the output the opposite of the input: 1 becomes 0, and 0 becomes 1.", zh: "让输出与输入相反：1 变成 0，0 变成 1。" },
    hint: { en: "One NAND gate does it. Give both of its inputs the same signal.", zh: "一个 NAND 门就够了。把同一个信号同时接到它的两个输入上。" },
    ins: ["A"],
    outs: ["out"],
  },
  "AND gate": {
    goal: { en: "The output is 1 only when A and B are both 1.", zh: "只有 A 和 B 都是 1 时，输出才是 1。" },
    hint: { en: "A NAND gives the opposite of what you want. You already know how to turn a signal over.", zh: "NAND 给出的正好与你要的相反。你已经知道怎样把一个信号翻转过来了。" },
    ins: ["A", "B"],
    outs: ["out"],
  },
  "OR gate": {
    goal: { en: "The output is 1 when A is 1, or B is 1, or both.", zh: "A 是 1，或者 B 是 1，或者两个都是 1 时，输出为 1。" },
    hint: { en: "Turn A over, turn B over, then NAND the two.", zh: "先把 A 翻转，再把 B 翻转，然后把这两个结果接到一个 NAND 上。" },
    ins: ["A", "B"],
    outs: ["out"],
  },
  "XOR gate": {
    goal: { en: "The output is 1 when A and B are different.", zh: "A 和 B 不相同时，输出为 1。" },
    hint: { en: "Four gates do it. Start with a NAND of A and B, then use its answer twice.", zh: "四个门就能做到。先做一个 A 和 B 的 NAND，然后把它的结果用两次。" },
    ins: ["A", "B"],
    outs: ["out"],
  },
  Multiplexer: {
    goal: { en: "A switch for signals. When pick is 0 the output follows A; when pick is 1 it follows B.", zh: "一个信号选择器。pick 为 0 时输出跟随 A；pick 为 1 时输出跟随 B。" },
    hint: { en: "Let A through only when pick is 0, let B through only when pick is 1, then join the two.", zh: "只在 pick 为 0 时让 A 通过，只在 pick 为 1 时让 B 通过，再把两路合起来。" },
    ins: ["A", "B", "pick"],
    outs: ["out"],
  },
  "Half adder": {
    goal: { en: "Add two bits. The sum is 1 when exactly one input is 1. The carry is 1 when both are.", zh: "把两位数相加。恰好有一个输入为 1 时，和为 1；两个都为 1 时，进位为 1。" },
    hint: { en: "The sum is an XOR. The carry is an AND.", zh: "和就是一个 XOR，进位就是一个 AND。" },
    ins: ["A", "B"],
    outs: ["sum", "carry"],
  },
  "Full adder": {
    goal: { en: "Add three bits: A, B and a carry coming in. Give the sum and the carry going out.", zh: "把三位数相加：A、B 和进来的进位。给出和，以及向外的进位。" },
    hint: { en: "Two half adders in a row, and one more gate to join their carries.", zh: "两个半加器前后相连，再用一个门把它们的进位合起来。" },
    ins: ["A", "B", "cin"],
    outs: ["sum", "carry"],
  },
  "4-bit adder": {
    goal: { en: "Add two 4-bit numbers and a carry in. Five lamps show the answer.", zh: "把两个 4 位数和一个进位相加，用五盏灯显示结果。" },
    hint: { en: "Four full adders in a chain, each handing its carry to the next. From here on you reuse chips you have passed.", zh: "四个全加器连成一串，每一个把进位交给下一个。从这一课起，你会重复使用自己已经通过的芯片。" },
    ins: [...bits("A", 4), ...bits("B", 4), "cin"],
    outs: ["1", "2", "4", "8", "16"],
  },
  Incrementer: {
    goal: { en: "Add one to a 4-bit number. Fifteen goes back to zero.", zh: "给一个 4 位数加一。十五加一回到零。" },
    hint: { en: "The lowest bit always flips. Any other bit flips when every bit below it is 1.", zh: "最低位总是翻转。其他每一位，只有当它下面的各位都是 1 时才翻转。" },
    ins: ["1", "2", "4", "8"],
    outs: ["1", "2", "4", "8"],
  },
  "Zero detector": {
    goal: { en: "The output is 1 only when all four inputs are 0.", zh: "只有四个输入全是 0 时，输出才是 1。" },
    hint: { en: "Find out whether any input is 1, then turn that over.", zh: "先判断有没有任何一个输入是 1，再把这个结果翻转。" },
    ins: ["1", "2", "4", "8"],
    outs: ["zero"],
  },
  "Instruction decoder": {
    goal: {
      en: "Three inputs carry a number from 0 to 7. Light the first output for 1, the second for 2, and so on up to 6. For 0 and 7, light nothing.",
      zh: "三个输入表示 0 到 7 的一个数。数是 1 时点亮第一个输出，是 2 时点亮第二个，依此类推到 6。数是 0 或 7 时，一个都不亮。",
    },
    hint: { en: "Make the turned-over version of each input first. Each output is then an AND of three signals.", zh: "先做出每个输入的翻转信号。之后每个输出都是三个信号的 AND。" },
    ins: ["1", "2", "4"],
    outs: ["LDI", "ADD", "NAND", "JMP", "JZ", "JC"],
  },
  "Memory bit": {
    goal: {
      en: "Remember one bit. When load is 1, take in data. When load is 0, keep what you hold. The output shows the bit held before this beat.",
      zh: "记住一位数据。load 为 1 时，存入 data；load 为 0 时，保持原来的值。输出显示这一拍之前保存的那一位。",
    },
    hint: { en: "A LATCH holds the bit. A multiplexer in front of it chooses between the old bit and the new data.", zh: "用一个 LATCH 保存这一位。在它前面放一个选择器，在旧值和新数据之间选择。" },
    ins: ["data", "load"],
    outs: ["bit"],
  },
  "4-bit register": {
    goal: { en: "Four memory bits side by side, sharing one load input.", zh: "四个记忆位并排放在一起，共用一个 load 输入。" },
    hint: { en: "Reuse your memory bit four times.", zh: "把你的记忆位芯片重复使用四次。" },
    ins: ["d1", "d2", "d4", "d8", "load"],
    outs: ["1", "2", "4", "8"],
  },
  "4-bit counter": {
    goal: { en: "Count up by one on every beat. When reset is 1, go to zero. The output shows the new count.", zh: "每一拍加一。reset 为 1 时回到零。输出显示新的计数值。" },
    hint: { en: "Four LATCHes, your incrementer, and on each bit a gate that reset can force to 0.", zh: "四个 LATCH，加上你的加一器，再在每一位上放一个能被 reset 强制为 0 的门。" },
    ins: ["reset"],
    outs: ["1", "2", "4", "8"],
  },
  ALU: {
    goal: {
      en: "The arithmetic part of a computer. Control lines choose what it does with A and B: pass B through, add them, NAND them, or leave A as it is.",
      zh: "计算机里负责运算的部分。控制线决定它对 A 和 B 做什么：直接输出 B、相加、做 NAND，或者保持 A 不变。",
    },
    hint: { en: "Build each answer, then let the control lines pick one, the way a multiplexer does.", zh: "先把每一种结果都算出来，再让控制线像选择器那样从中选出一个。" },
    ins: [...bits("A", 4), ...bits("B", 4), "ldi", "add", "nand", "flag"],
    outs: ["1", "2", "4", "8", "carry"],
  },
  "Sillu-4 computer": {
    goal: {
      en: "A computer. Each beat it reads one instruction: a 3-bit operation and a 4-bit number. It keeps a program counter, an accumulator and a carry flag.",
      zh: "一台计算机。每一拍读入一条指令：3 位的操作码和 4 位的数字。它保存着程序计数器、累加器和进位标志。",
    },
    hint: { en: "Decoder, ALU, incrementer, zero detector and nine LATCHes. The decoder's outputs steer everything else.", zh: "译码器、ALU、加一器、零检测器，再加九个 LATCH。译码器的输出指挥其余的一切。" },
    ins: ["op1", "op2", "op4", "n1", "n2", "n4", "n8"],
    outs: ["pc1", "pc2", "pc4", "pc8", "a1", "a2", "a4", "a8", "carry"],
  },
};

const LETTERS = "ABCDEFGHIJKLMNOP";

/** A lesson's pin names, or plain letters and numbers when the lesson is not one we have written about. */
export function pinNames(name: string, nIn: number, nOut: number): { ins: string[]; outs: string[] } {
  const text = LESSON_TEXT[name];
  if (text !== undefined && text.ins.length === nIn && text.outs.length === nOut) return { ins: text.ins, outs: text.outs };
  return {
    ins: Array.from({ length: nIn }, (_, i) => LETTERS[i] ?? `in${i + 1}`),
    outs: Array.from({ length: nOut }, (_, i) => (nOut === 1 ? "out" : `out${i + 1}`)),
  };
}
