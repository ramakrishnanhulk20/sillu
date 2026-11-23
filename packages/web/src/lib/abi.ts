// Written by scripts/make-abi.mjs from the compiled contracts. Do not edit by hand.

export const fabAbi = [
  {
    "type": "function",
    "name": "tapeOut",
    "inputs": [
      {
        "name": "lessonId",
        "type": "uint256"
      },
      {
        "name": "netlist",
        "type": "bytes"
      },
      {
        "name": "nIn",
        "type": "uint32"
      },
      {
        "name": "nOut",
        "type": "uint32"
      }
    ],
    "outputs": [
      {
        "name": "circuitId",
        "type": "uint256"
      }
    ],
    "stateMutability": "payable"
  },
  {
    "type": "function",
    "name": "designDigest",
    "inputs": [
      {
        "name": "design",
        "type": "tuple",
        "components": [
          {
            "name": "learner",
            "type": "address"
          },
          {
            "name": "lessonId",
            "type": "uint256"
          },
          {
            "name": "netlistHash",
            "type": "bytes32"
          },
          {
            "name": "nIn",
            "type": "uint32"
          },
          {
            "name": "nOut",
            "type": "uint32"
          },
          {
            "name": "nonce",
            "type": "uint256"
          },
          {
            "name": "deadline",
            "type": "uint256"
          }
        ]
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "bytes32"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "priceOf",
    "inputs": [
      {
        "name": "lessonId",
        "type": "uint256"
      }
    ],
    "outputs": [
      {
        "name": "price",
        "type": "uint256"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "isFree",
    "inputs": [
      {
        "name": "lessonId",
        "type": "uint256"
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "bool"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "freeTriesLeft",
    "inputs": [
      {
        "name": "learner",
        "type": "address"
      },
      {
        "name": "lessonId",
        "type": "uint256"
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "uint256"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "freeTriesUsed",
    "inputs": [
      {
        "name": "learner",
        "type": "address"
      },
      {
        "name": "lessonId",
        "type": "uint256"
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "uint256"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "freeTriesPerLesson",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "uint256"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "paused",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "bool"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "relay",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "address"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "dailyFreeCap",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "uint64"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "freeChipsToday",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "uint64"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "freeDay",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "uint64"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "okbFloat",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "uint256"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "makerOf",
    "inputs": [
      {
        "name": "circuitId",
        "type": "uint256"
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "address"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "event",
    "name": "ChipTapedOut",
    "inputs": [
      {
        "name": "maker",
        "type": "address",
        "indexed": true
      },
      {
        "name": "lessonId",
        "type": "uint256",
        "indexed": true
      },
      {
        "name": "circuitId",
        "type": "uint256",
        "indexed": true
      },
      {
        "name": "sponsored",
        "type": "bool",
        "indexed": false
      },
      {
        "name": "nandParts",
        "type": "uint256",
        "indexed": false
      },
      {
        "name": "latchParts",
        "type": "uint256",
        "indexed": false
      }
    ],
    "anonymous": false
  }
] as const;

export const graderAbi = [
  {
    "type": "function",
    "name": "statusOf",
    "inputs": [
      {
        "name": "circuitId",
        "type": "uint256"
      }
    ],
    "outputs": [
      {
        "name": "status",
        "type": "uint8"
      },
      {
        "name": "testsDone",
        "type": "uint32"
      },
      {
        "name": "testsTotal",
        "type": "uint32"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "grade",
    "inputs": [
      {
        "name": "circuitId",
        "type": "uint256"
      }
    ],
    "outputs": [
      {
        "name": "status",
        "type": "uint8"
      }
    ],
    "stateMutability": "nonpayable"
  },
  {
    "type": "function",
    "name": "gasToFinish",
    "inputs": [
      {
        "name": "circuitId",
        "type": "uint256"
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "uint256"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "passOf",
    "inputs": [
      {
        "name": "learner",
        "type": "address"
      },
      {
        "name": "lessonId",
        "type": "uint256"
      }
    ],
    "outputs": [
      {
        "name": "circuitId",
        "type": "uint256"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "passesOf",
    "inputs": [
      {
        "name": "learner",
        "type": "address"
      }
    ],
    "outputs": [
      {
        "name": "list",
        "type": "tuple[]",
        "components": [
          {
            "name": "lessonId",
            "type": "uint256"
          },
          {
            "name": "circuitId",
            "type": "uint256"
          },
          {
            "name": "seedBlock",
            "type": "uint64"
          },
          {
            "name": "testsRun",
            "type": "uint32"
          },
          {
            "name": "gates",
            "type": "uint32"
          },
          {
            "name": "sameDesignAs",
            "type": "uint256"
          }
        ]
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "chip",
    "inputs": [
      {
        "name": "circuitId",
        "type": "uint256"
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "tuple",
        "components": [
          {
            "name": "learner",
            "type": "address"
          },
          {
            "name": "lessonId",
            "type": "uint256"
          },
          {
            "name": "status",
            "type": "uint8"
          },
          {
            "name": "seedBlock",
            "type": "uint64"
          },
          {
            "name": "testsDone",
            "type": "uint32"
          },
          {
            "name": "testsTotal",
            "type": "uint32"
          },
          {
            "name": "beatsDone",
            "type": "uint32"
          },
          {
            "name": "gates",
            "type": "uint32"
          },
          {
            "name": "reuses",
            "type": "uint32"
          }
        ]
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "sameDesignAs",
    "inputs": [
      {
        "name": "circuitId",
        "type": "uint256"
      }
    ],
    "outputs": [
      {
        "name": "earlierCircuitId",
        "type": "uint256"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "recordOf",
    "inputs": [
      {
        "name": "lessonId",
        "type": "uint256"
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "tuple",
        "components": [
          {
            "name": "circuitId",
            "type": "uint256"
          },
          {
            "name": "holder",
            "type": "address"
          },
          {
            "name": "gates",
            "type": "uint32"
          }
        ]
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "event",
    "name": "Graded",
    "inputs": [
      {
        "name": "circuitId",
        "type": "uint256",
        "indexed": true
      },
      {
        "name": "learner",
        "type": "address",
        "indexed": true
      },
      {
        "name": "lessonId",
        "type": "uint256",
        "indexed": true
      },
      {
        "name": "status",
        "type": "uint8",
        "indexed": false
      },
      {
        "name": "testsRun",
        "type": "uint32",
        "indexed": false
      },
      {
        "name": "failedRun",
        "type": "uint32",
        "indexed": false
      },
      {
        "name": "failedBeat",
        "type": "uint32",
        "indexed": false
      }
    ],
    "anonymous": false
  },
  {
    "type": "event",
    "name": "GradingPaused",
    "inputs": [
      {
        "name": "circuitId",
        "type": "uint256",
        "indexed": true
      },
      {
        "name": "testsDone",
        "type": "uint32",
        "indexed": false
      },
      {
        "name": "beatsDone",
        "type": "uint32",
        "indexed": false
      }
    ],
    "anonymous": false
  }
] as const;

export const credentialAbi = [
  {
    "type": "function",
    "name": "tokenOf",
    "inputs": [
      {
        "name": "learner",
        "type": "address"
      },
      {
        "name": "lessonId",
        "type": "uint256"
      }
    ],
    "outputs": [
      {
        "name": "tokenId",
        "type": "uint256"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "tokenURI",
    "inputs": [
      {
        "name": "tokenId",
        "type": "uint256"
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "string"
      }
    ],
    "stateMutability": "view"
  }
] as const;

/** Every error the Fab, the Grader and the Credential can answer with, so a refusal can be named. */
export const errorsAbi = [
  {
    "type": "error",
    "name": "AlreadyIssued",
    "inputs": [
      {
        "name": "learner",
        "type": "address"
      },
      {
        "name": "lessonId",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "AlreadyPassed",
    "inputs": [
      {
        "name": "lessonId",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "AlreadySubmitted",
    "inputs": [
      {
        "name": "circuitId",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "AmountAboveLedger",
    "inputs": []
  },
  {
    "type": "error",
    "name": "BadFreeTries",
    "inputs": [
      {
        "name": "tries",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "BemCostAboveCeiling",
    "inputs": [
      {
        "name": "cost",
        "type": "uint256"
      },
      {
        "name": "ceiling",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "BemCostMismatch",
    "inputs": [
      {
        "name": "expected",
        "type": "uint256"
      },
      {
        "name": "spent",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "BemFloatTooLow",
    "inputs": [
      {
        "name": "cost",
        "type": "uint256"
      },
      {
        "name": "float",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "BemIsTheFloat",
    "inputs": []
  },
  {
    "type": "error",
    "name": "ChipNotDelivered",
    "inputs": [
      {
        "name": "circuitId",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "ChipNotReceived",
    "inputs": [
      {
        "name": "circuitId",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "DailyFreeCapReached",
    "inputs": []
  },
  {
    "type": "error",
    "name": "ECDSAInvalidSignature",
    "inputs": []
  },
  {
    "type": "error",
    "name": "ECDSAInvalidSignatureLength",
    "inputs": [
      {
        "name": "length",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "ECDSAInvalidSignatureS",
    "inputs": [
      {
        "name": "s",
        "type": "bytes32"
      }
    ]
  },
  {
    "type": "error",
    "name": "EnforcedPause",
    "inputs": []
  },
  {
    "type": "error",
    "name": "ERC721IncorrectOwner",
    "inputs": [
      {
        "name": "sender",
        "type": "address"
      },
      {
        "name": "tokenId",
        "type": "uint256"
      },
      {
        "name": "owner",
        "type": "address"
      }
    ]
  },
  {
    "type": "error",
    "name": "ERC721InsufficientApproval",
    "inputs": [
      {
        "name": "operator",
        "type": "address"
      },
      {
        "name": "tokenId",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "ERC721InvalidApprover",
    "inputs": [
      {
        "name": "approver",
        "type": "address"
      }
    ]
  },
  {
    "type": "error",
    "name": "ERC721InvalidOperator",
    "inputs": [
      {
        "name": "operator",
        "type": "address"
      }
    ]
  },
  {
    "type": "error",
    "name": "ERC721InvalidOwner",
    "inputs": [
      {
        "name": "owner",
        "type": "address"
      }
    ]
  },
  {
    "type": "error",
    "name": "ERC721InvalidReceiver",
    "inputs": [
      {
        "name": "receiver",
        "type": "address"
      }
    ]
  },
  {
    "type": "error",
    "name": "ERC721InvalidSender",
    "inputs": [
      {
        "name": "sender",
        "type": "address"
      }
    ]
  },
  {
    "type": "error",
    "name": "ERC721NonexistentToken",
    "inputs": [
      {
        "name": "tokenId",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "ExpectedPause",
    "inputs": []
  },
  {
    "type": "error",
    "name": "FailedCall",
    "inputs": []
  },
  {
    "type": "error",
    "name": "ForeignReuse",
    "inputs": [
      {
        "name": "processor",
        "type": "address"
      }
    ]
  },
  {
    "type": "error",
    "name": "InsufficientBalance",
    "inputs": [
      {
        "name": "balance",
        "type": "uint256"
      },
      {
        "name": "needed",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "InvalidShortString",
    "inputs": []
  },
  {
    "type": "error",
    "name": "LessonNotFree",
    "inputs": [
      {
        "name": "lessonId",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "LessonNotGradedInTapeOut",
    "inputs": [
      {
        "name": "lessonId",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "LessonRetired",
    "inputs": [
      {
        "name": "lessonId",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "MissingRequiredLesson",
    "inputs": [
      {
        "name": "lessonId",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "NetlistHashMismatch",
    "inputs": []
  },
  {
    "type": "error",
    "name": "NetlistTooLong",
    "inputs": [
      {
        "name": "length",
        "type": "uint256"
      },
      {
        "name": "limit",
        "type": "uint32"
      }
    ]
  },
  {
    "type": "error",
    "name": "NoFreeTriesLeft",
    "inputs": [
      {
        "name": "lessonId",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "NonTransferable",
    "inputs": []
  },
  {
    "type": "error",
    "name": "NotEnoughGas",
    "inputs": []
  },
  {
    "type": "error",
    "name": "NotForSale",
    "inputs": [
      {
        "name": "lessonId",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "NothingToGrade",
    "inputs": [
      {
        "name": "circuitId",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "NothingToMove",
    "inputs": []
  },
  {
    "type": "error",
    "name": "OkbFloatTooLow",
    "inputs": [
      {
        "name": "fee",
        "type": "uint256"
      },
      {
        "name": "float",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "OnlyFab",
    "inputs": []
  },
  {
    "type": "error",
    "name": "OnlyGrader",
    "inputs": []
  },
  {
    "type": "error",
    "name": "OnlyRelay",
    "inputs": []
  },
  {
    "type": "error",
    "name": "OwnableInvalidOwner",
    "inputs": [
      {
        "name": "owner",
        "type": "address"
      }
    ]
  },
  {
    "type": "error",
    "name": "OwnableUnauthorizedAccount",
    "inputs": [
      {
        "name": "account",
        "type": "address"
      }
    ]
  },
  {
    "type": "error",
    "name": "PartsNotBurned",
    "inputs": []
  },
  {
    "type": "error",
    "name": "PinMismatch",
    "inputs": []
  },
  {
    "type": "error",
    "name": "PinMismatch",
    "inputs": [
      {
        "name": "nIn",
        "type": "uint32"
      },
      {
        "name": "nOut",
        "type": "uint32"
      }
    ]
  },
  {
    "type": "error",
    "name": "PriceBelowTapeOutFee",
    "inputs": [
      {
        "name": "price",
        "type": "uint256"
      },
      {
        "name": "fee",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "ReentrancyGuardReentrantCall",
    "inputs": []
  },
  {
    "type": "error",
    "name": "RenounceDisabled",
    "inputs": []
  },
  {
    "type": "error",
    "name": "ReuseNotPassedByMaker",
    "inputs": [
      {
        "name": "circuitId",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "SafeCastOverflowedUintDowncast",
    "inputs": [
      {
        "name": "bits",
        "type": "uint8"
      },
      {
        "name": "value",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "SafeERC20FailedOperation",
    "inputs": [
      {
        "name": "token",
        "type": "address"
      }
    ]
  },
  {
    "type": "error",
    "name": "SeedNotReady",
    "inputs": [
      {
        "name": "seedBlock",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "SeedUnavailable",
    "inputs": [
      {
        "name": "seedBlock",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "SignatureExpired",
    "inputs": [
      {
        "name": "deadline",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "StaleSignature",
    "inputs": [
      {
        "name": "expected",
        "type": "uint256"
      },
      {
        "name": "got",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "StringTooLong",
    "inputs": [
      {
        "name": "str",
        "type": "string"
      }
    ]
  },
  {
    "type": "error",
    "name": "TooManyGates",
    "inputs": [
      {
        "name": "gates",
        "type": "uint32"
      },
      {
        "name": "limit",
        "type": "uint32"
      }
    ]
  },
  {
    "type": "error",
    "name": "TooManyParts",
    "inputs": [
      {
        "name": "parts",
        "type": "uint256"
      },
      {
        "name": "limit",
        "type": "uint32"
      }
    ]
  },
  {
    "type": "error",
    "name": "TooManyReuses",
    "inputs": [
      {
        "name": "reuses",
        "type": "uint256"
      },
      {
        "name": "limit",
        "type": "uint32"
      }
    ]
  },
  {
    "type": "error",
    "name": "TooMuchMemory",
    "inputs": [
      {
        "name": "stateBits",
        "type": "uint32"
      },
      {
        "name": "limit",
        "type": "uint32"
      }
    ]
  },
  {
    "type": "error",
    "name": "TruncatedRecord",
    "inputs": [
      {
        "name": "offset",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "UnexpectedParts",
    "inputs": []
  },
  {
    "type": "error",
    "name": "UnknownChip",
    "inputs": [
      {
        "name": "circuitId",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "UnknownLesson",
    "inputs": [
      {
        "name": "lessonId",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "UnknownRecord",
    "inputs": [
      {
        "name": "offset",
        "type": "uint256"
      },
      {
        "name": "kind",
        "type": "uint8"
      }
    ]
  },
  {
    "type": "error",
    "name": "WiringMismatch",
    "inputs": []
  },
  {
    "type": "error",
    "name": "WrongPrice",
    "inputs": [
      {
        "name": "price",
        "type": "uint256"
      },
      {
        "name": "sent",
        "type": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "WrongSigner",
    "inputs": [
      {
        "name": "signer",
        "type": "address"
      }
    ]
  },
  {
    "type": "error",
    "name": "ZeroAddress",
    "inputs": []
  }
] as const;
