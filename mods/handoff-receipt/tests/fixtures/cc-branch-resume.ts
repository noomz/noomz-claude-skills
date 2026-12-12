// Scrubbed replay fixture (see `source` and `scrubbed`). Generated from the probe recording; edit by hand only to scrub.
export default {
 "source": "research/13-claude-code-live-probe/rec-branch-resume.json (CC 2.1.341, loopback mock, synthetic workspace)",
 "scrubbed": "paths moved under /ws and /cfg; message texts replaced, except the prompt; 5 rows the recorder cut at 700 chars replaced by synthetic attachment rows",
 "rows": [
  {
   "ev": "classic.InstructionsLoaded",
   "e": {
    "session_id": "94209f6b-4e58-44f8-ab88-4569df3bde28",
    "transcript_path": "/cfg/projects/-ws/94209f6b-4e58-44f8-ab88-4569df3bde28.jsonl",
    "cwd": "/ws",
    "hook_event_name": "InstructionsLoaded",
    "file_path": "/ws/CLAUDE.md",
    "memory_type": "Project",
    "load_reason": "session_start"
   }
  },
  {
   "ev": "session.start",
   "e": {
    "cwd": "/ws",
    "surface": "terminal",
    "isInteractive": true
   }
  },
  {
   "ev": "classic.SessionStart",
   "e": {
    "session_id": "94209f6b-4e58-44f8-ab88-4569df3bde28",
    "transcript_path": "/cfg/projects/-ws/94209f6b-4e58-44f8-ab88-4569df3bde28.jsonl",
    "cwd": "/ws",
    "hook_event_name": "SessionStart",
    "source": "startup",
    "model": "claude-sonnet-5-5"
   }
  },
  {
   "ev": "prompt.submit",
   "e": {
    "text": "hello instr",
    "wait": false,
    "origin": {
     "kind": "composer"
    }
   }
  },
  {
   "ev": "classic.UserPromptSubmit",
   "e": {
    "session_id": "94209f6b-4e58-44f8-ab88-4569df3bde28",
    "transcript_path": "/cfg/projects/-ws/94209f6b-4e58-44f8-ab88-4569df3bde28.jsonl",
    "cwd": "/ws",
    "prompt_id": "b841ff7a-602b-4758-8a4f-4fa7051d59a3",
    "permission_mode": "auto",
    "hook_event_name": "UserPromptSubmit",
    "prompt": "hello instr"
   }
  },
  {
   "ev": "session.append",
   "e": {
    "message": {
     "type": "user",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "hello instr"
      }
     ]
    },
    "door": "prompt",
    "origin": {
     "kind": "composer"
    },
    "uuid": "398e1e6f-3035-4047-925f-deabafd65c16"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "recorder truncated this row",
   "e": {
    "message": {
     "type": "attachment",
     "name": "truncated-7",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 7>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "00000000-0000-4000-8000-000000000007"
   }
  },
  {
   "ev": "session.append",
   "e": {
    "message": {
     "type": "attachment",
     "name": "model",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment/model>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "83c94ec3-b9f5-45c0-bfd7-a15f8fee4b2e"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "recorder truncated this row",
   "e": {
    "message": {
     "type": "attachment",
     "name": "truncated-9",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 9>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "00000000-0000-4000-8000-000000000009"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "recorder truncated this row",
   "e": {
    "message": {
     "type": "attachment",
     "name": "truncated-10",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 10>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "00000000-0000-4000-8000-000000000010"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "recorder truncated this row",
   "e": {
    "message": {
     "type": "attachment",
     "name": "truncated-11",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 11>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "00000000-0000-4000-8000-000000000011"
   }
  },
  {
   "ev": "session.append",
   "e": {
    "message": {
     "type": "attachment",
     "name": "auto_mode",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment/auto_mode>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "8fe47e90-9d84-4104-8a6a-af1b250d662e"
   }
  },
  {
   "ev": "session.append",
   "e": {
    "message": {
     "type": "attachment",
     "name": "instructions",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment/instructions>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "536b39c9-f8a0-4b93-b705-50c81b96d684"
   }
  },
  {
   "ev": "session.append",
   "e": {
    "message": {
     "type": "attachment",
     "name": "session_context",
     "role": "user",
     "content": []
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "81150866-ed24-42ff-81f2-6a92703f0053"
   }
  },
  {
   "ev": "session.append",
   "e": {
    "message": {
     "type": "attachment",
     "name": "date",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment/date>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "d696edcd-4ebb-4020-954d-86d5aa1ef127"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "recorder truncated this row",
   "e": {
    "message": {
     "type": "attachment",
     "name": "truncated-16",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 16>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "00000000-0000-4000-8000-000000000016"
   }
  },
  {
   "ev": "session.append",
   "e": {
    "message": {
     "type": "attachment",
     "name": "prompt_snapshot",
     "content": []
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "f423caf8-01e2-4c7d-92e1-a79d0d94d92a"
   }
  },
  {
   "ev": "session.append",
   "e": {
    "message": {
     "type": "assistant",
     "role": "assistant",
     "content": [
      {
       "type": "text",
       "text": "<synthetic response/assistant>"
      }
     ]
    },
    "door": "response",
    "origin": {
     "kind": "model",
     "model": "claude-sonnet-5-5"
    },
    "uuid": "d349048b-30a4-45df-a628-6cd986a163ca"
   }
  },
  {
   "ev": "session.append",
   "e": {
    "message": {
     "type": "attachment",
     "name": "prompt_snapshot",
     "content": []
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "bc5380b6-b2b5-4ec7-b816-de49d006c4aa"
   }
  },
  {
   "ev": "session.append",
   "e": {
    "message": {
     "type": "system",
     "name": "turn_duration",
     "content": []
    },
    "door": "notice",
    "origin": {
     "kind": "engine"
    },
    "uuid": "36a5de07-c621-411f-b119-fac6eceefb2d"
   }
  },
  {
   "ev": "command.run",
   "e": {
    "command": "branch",
    "args": "",
    "origin": {
     "kind": "composer"
    },
    "presentation": {
     "isFullscreen": true,
     "columns": 150
    }
   }
  },
  {
   "ev": "session.load",
   "e": {
    "messages": [
     {
      "role": "user",
      "text": "",
      "toolUses": [],
      "handle": "398e1e6f-3035-4047-925f-deabafd65c16"
     },
     {
      "role": "assistant",
      "text": "",
      "toolUses": [],
      "handle": "d349048b-30a4-45df-a628-6cd986a163ca"
     }
    ]
   }
  },
  {
   "ev": "classic.SessionStart",
   "e": {
    "session_id": "a7e2b090-a2e8-4a2f-b50d-6816d81eca77",
    "transcript_path": "/cfg/projects/-ws/a7e2b090-a2e8-4a2f-b50d-6816d81eca77.jsonl",
    "cwd": "/ws",
    "prompt_id": "acfa71cc-169e-449c-a15c-36ac2cd5ce5f",
    "hook_event_name": "SessionStart",
    "source": "fork",
    "model": "claude-sonnet-5-5",
    "session_title": "hello instr (Branch)",
    "seconds_since_last_response": 19,
    "context_tokens": 105,
    "prompt_cache_likely_expired": false
   }
  },
  {
   "ev": "session.append",
   "e": {
    "message": {
     "type": "system",
     "name": "local_command",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic command/local_command>"
      }
     ]
    },
    "door": "command",
    "origin": {
     "kind": "engine"
    },
    "uuid": "e27c4225-edb6-4804-81d0-24b132269eb1"
   }
  },
  {
   "ev": "session.append",
   "e": {
    "message": {
     "type": "system",
     "name": "local_command",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic command/local_command>"
      }
     ]
    },
    "door": "command",
    "origin": {
     "kind": "engine"
    },
    "uuid": "3368aa88-a1f4-4b67-8fb5-be0f52449bae"
   }
  },
  {
   "ev": "command.run",
   "e": {
    "command": "resume",
    "args": "94209f6b-4e58-44f8-ab88-4569df3bde28",
    "origin": {
     "kind": "composer"
    },
    "presentation": {
     "isFullscreen": true,
     "columns": 150
    }
   }
  },
  {
   "ev": "session.load",
   "e": {
    "id": "94209f6b-4e58-44f8-ab88-4569df3bde28"
   }
  },
  {
   "ev": "classic.SessionStart",
   "e": {
    "session_id": "94209f6b-4e58-44f8-ab88-4569df3bde28",
    "transcript_path": "/cfg/projects/-ws/94209f6b-4e58-44f8-ab88-4569df3bde28.jsonl",
    "cwd": "/ws",
    "prompt_id": "15ae336a-c2a0-4d2d-a82d-4c778faabac7",
    "hook_event_name": "SessionStart",
    "source": "resume",
    "model": "claude-sonnet-5-5",
    "seconds_since_last_response": 30,
    "context_tokens": 105,
    "prompt_cache_likely_expired": false
   }
  }
 ]
} as const
