// Scrubbed replay fixture (see `source` and `scrubbed`). Generated from the probe recording; edit by hand only to scrub.
export default {
 "source": "research/13-claude-code-live-probe/rec-clear-compact-2.1.345.json (CC 2.1.345, loopback mock, synthetic workspace, mod-only: no classic subscriber)",
 "scrubbed": "paths moved under /ws, /cfg and /home/p; message texts replaced except prompts",
 "rows": [
  {
   "ev": "classic.SessionStart",
   "e": {
    "session_id": "8e86c140-05ad-4d45-a574-8bbbc7a1ad8a",
    "transcript_path": "/cfg/projects/-ws/8e86c140-05ad-4d45-a574-8bbbc7a1ad8a.jsonl",
    "cwd": "/ws",
    "hook_event_name": "SessionStart",
    "source": "startup",
    "model": "claude-haiku-5-5"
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
   "ev": "classic.InstructionsLoaded",
   "e": {
    "session_id": "8e86c140-05ad-4d45-a574-8bbbc7a1ad8a",
    "transcript_path": "/cfg/projects/-ws/8e86c140-05ad-4d45-a574-8bbbc7a1ad8a.jsonl",
    "cwd": "/ws",
    "hook_event_name": "InstructionsLoaded",
    "file_path": "/home/p/.claude/CLAUDE.md",
    "memory_type": "Project",
    "load_reason": "session_start"
   }
  },
  {
   "ev": "classic.InstructionsLoaded",
   "e": {
    "session_id": "8e86c140-05ad-4d45-a574-8bbbc7a1ad8a",
    "transcript_path": "/cfg/projects/-ws/8e86c140-05ad-4d45-a574-8bbbc7a1ad8a.jsonl",
    "cwd": "/ws",
    "hook_event_name": "InstructionsLoaded",
    "file_path": "/ws/CLAUDE.md",
    "memory_type": "Project",
    "load_reason": "session_start"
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
       "text": "RUNBASH please"
      }
     ]
    },
    "door": "prompt",
    "origin": {
     "kind": "composer"
    },
    "uuid": "a723163c-8914-4ad6-bf0d-ca5712925f70"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 1>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "59510300-2cdc-4c62-aa46-d39a1ea82aae"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 2>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "2666841d-a13b-4b9c-bd7d-3c75f2166ddc"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 3>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "6bdfbe37-028c-4b5d-878d-2fd727faccdb"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic undefined 4>"
      }
     ]
    },
    "origin": {
     "kind": "engine"
    }
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic undefined 5>"
      }
     ]
    },
    "origin": {
     "kind": "engine"
    }
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 6>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "35241af9-98d7-46e0-a3bb-8e6a3da3b03b"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic undefined 7>"
      }
     ]
    },
    "origin": {
     "kind": "engine"
    }
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 8>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "fe8f2008-96b0-4cfd-b10f-f7bde09a7747"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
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
    "uuid": "d0dcd04e-6966-4bc9-9c1a-c1eccb157261"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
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
    "uuid": "e5a858d3-e845-4040-8367-02efa4d39618"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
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
    "uuid": "ffc2f9b9-fbb2-40cd-9d4e-c6ac80b7420e"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "assistant",
     "role": "assistant",
     "content": [
      {
       "type": "text",
       "text": "<synthetic response 12>"
      }
     ]
    },
    "door": "response",
    "origin": {
     "kind": "model",
     "model": "claude-haiku-5-5"
    },
    "uuid": "e1707166-b39a-480d-b420-946a63dddfbe"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 13>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "383a8041-2684-4518-8c56-727109b36c2c"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "system",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic notice 14>"
      }
     ]
    },
    "door": "notice",
    "origin": {
     "kind": "engine"
    },
    "uuid": "3dbfca0d-9f11-4ae6-8ec6-8230a84c0ed7"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "user",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic note 15>"
      }
     ]
    },
    "door": "note",
    "origin": {
     "kind": "engine"
    },
    "uuid": "16a311db-e484-4af7-aabf-131b3cc7a3e8"
   }
  },
  {
   "ev": "command.run",
   "e": {
    "command": "compact",
    "args": "",
    "origin": {
     "kind": "composer"
    },
    "presentation": {
     "isFullscreen": true,
     "columns": 122
    }
   }
  },
  {
   "ev": "session.compact",
   "e": {
    "trigger": "manual",
    "messages": [
     {
      "role": "user",
      "text": "RUNBASH please",
      "toolUses": [],
      "handle": "a723163c-8914-4ad6-bf0d-ca5712925f70"
     },
     {
      "role": "assistant",
      "text": "mock reply 2",
      "toolUses": [],
      "handle": "e1707166-b39a-480d-b420-946a63dddfbe"
     }
    ]
   }
  },
  {
   "ev": "classic.PreCompact",
   "e": {
    "session_id": "8e86c140-05ad-4d45-a574-8bbbc7a1ad8a",
    "transcript_path": "/cfg/projects/-ws/8e86c140-05ad-4d45-a574-8bbbc7a1ad8a.jsonl",
    "cwd": "/ws",
    "prompt_id": "9eff2c0c-8ddc-461a-bcfe-e4dd027976ee",
    "hook_event_name": "PreCompact",
    "trigger": "manual",
    "custom_instructions": null
   }
  },
  {
   "ev": "classic.SubagentStop",
   "e": {
    "session_id": "8e86c140-05ad-4d45-a574-8bbbc7a1ad8a",
    "transcript_path": "/cfg/projects/-ws/8e86c140-05ad-4d45-a574-8bbbc7a1ad8a.jsonl",
    "cwd": "/ws",
    "prompt_id": "9eff2c0c-8ddc-461a-bcfe-e4dd027976ee",
    "permission_mode": "auto",
    "agent_id": "a8c1774835f945281",
    "agent_type": "",
    "effort": {
     "level": "medium"
    },
    "model": "claude-haiku-5-5",
    "context_window": {
     "context_window_size": 1000000
    },
    "hook_event_name": "SubagentStop",
    "stop_hook_active": false,
    "agent_transcript_path": "/cfg/projects/-ws/8e86c140-05ad-4d45-a574-8bbbc7a1ad8a/subagents/agent-a8c1774835f945281.jsonl",
    "last_assistant_message": "<synthetic>",
    "background_tasks": [],
    "session_crons": []
   }
  },
  {
   "ev": "classic.SubagentStop",
   "e": {
    "session_id": "8e86c140-05ad-4d45-a574-8bbbc7a1ad8a",
    "transcript_path": "/cfg/projects/-ws/8e86c140-05ad-4d45-a574-8bbbc7a1ad8a.jsonl",
    "cwd": "/ws",
    "prompt_id": "9eff2c0c-8ddc-461a-bcfe-e4dd027976ee",
    "permission_mode": "auto",
    "agent_id": "a42311efd013ca0cf",
    "agent_type": "",
    "effort": {
     "level": "medium"
    },
    "model": "claude-haiku-5-5",
    "context_window": {
     "context_window_size": 1000000
    },
    "hook_event_name": "SubagentStop",
    "stop_hook_active": false,
    "agent_transcript_path": "/cfg/projects/-ws/8e86c140-05ad-4d45-a574-8bbbc7a1ad8a/subagents/agent-a42311efd013ca0cf.jsonl",
    "last_assistant_message": "<synthetic>",
    "background_tasks": [],
    "session_crons": []
   }
  },
  {
   "ev": "classic.SessionStart",
   "e": {
    "session_id": "8e86c140-05ad-4d45-a574-8bbbc7a1ad8a",
    "transcript_path": "/cfg/projects/-ws/8e86c140-05ad-4d45-a574-8bbbc7a1ad8a.jsonl",
    "cwd": "/ws",
    "prompt_id": "9eff2c0c-8ddc-461a-bcfe-e4dd027976ee",
    "hook_event_name": "SessionStart",
    "source": "compact",
    "model": "claude-haiku-5-5"
   }
  },
  {
   "ev": "classic.PostCompact",
   "e": {
    "session_id": "8e86c140-05ad-4d45-a574-8bbbc7a1ad8a",
    "transcript_path": "/cfg/projects/-ws/8e86c140-05ad-4d45-a574-8bbbc7a1ad8a.jsonl",
    "cwd": "/ws",
    "prompt_id": "9eff2c0c-8ddc-461a-bcfe-e4dd027976ee",
    "hook_event_name": "PostCompact",
    "trigger": "manual",
    "compact_summary": "mock reply 4"
   }
  },
  {
   "ev": "session.compact.result",
   "e": {
    "messages": [
     {
      "role": "user",
      "text": "<synthetic continuation>",
      "toolUses": [],
      "handle": "62360178-dde6-4c97-903b-c5528f480a05"
     }
    ],
    "tokensBefore": 105,
    "tokensAfter": 2995,
    "usage": {
     "input_tokens": 0,
     "output_tokens": 5,
     "cache_read_input_tokens": 0,
     "cache_creation_input_tokens": 0
    }
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "system",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic compaction 16>"
      }
     ]
    },
    "door": "compaction",
    "origin": {
     "kind": "engine"
    },
    "uuid": "2cad3c62-5bcc-462f-a2f7-61a7a94609cd"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "user",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic compaction 17>"
      }
     ]
    },
    "door": "compaction",
    "origin": {
     "kind": "engine"
    },
    "uuid": "62360178-dde6-4c97-903b-c5528f480a05"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "user",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic command 18>"
      }
     ]
    },
    "door": "command",
    "origin": {
     "kind": "unclassified"
    },
    "uuid": "2468d258-98be-4b94-985c-f4bf0c9fcf84"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "user",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic command 19>"
      }
     ]
    },
    "door": "command",
    "origin": {
     "kind": "unclassified"
    },
    "uuid": "16a311db-e484-4af7-aabf-131b3cc7a3e8"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "user",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic compaction 20>"
      }
     ]
    },
    "door": "compaction",
    "origin": {
     "kind": "engine"
    },
    "uuid": "11508796-7461-444f-b182-ac2808ce8d5d"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 21>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "2cc82dbf-b6d0-4d88-a4ef-4618a8b85d17"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 22>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "3974cf13-ed38-495d-b830-63e90eafc183"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic undefined 23>"
      }
     ]
    },
    "origin": {
     "kind": "engine"
    }
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic undefined 24>"
      }
     ]
    },
    "origin": {
     "kind": "engine"
    }
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 25>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "a5f02b0d-e340-4ee1-a68f-103d77cdcc44"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 26>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "2c5f15f7-a64e-4a25-ae09-522d39e8d709"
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
       "text": "RUNBASH please"
      }
     ]
    },
    "door": "prompt",
    "origin": {
     "kind": "composer"
    },
    "uuid": "d2f6e01c-cf47-444a-8a4f-8319cdb5eb4a"
   }
  },
  {
   "ev": "classic.InstructionsLoaded",
   "e": {
    "session_id": "8e86c140-05ad-4d45-a574-8bbbc7a1ad8a",
    "transcript_path": "/cfg/projects/-ws/8e86c140-05ad-4d45-a574-8bbbc7a1ad8a.jsonl",
    "cwd": "/ws",
    "prompt_id": "328bdf22-be9e-495b-88cd-c964e5ba78f7",
    "hook_event_name": "InstructionsLoaded",
    "file_path": "/home/p/.claude/CLAUDE.md",
    "memory_type": "Project",
    "load_reason": "compact"
   }
  },
  {
   "ev": "classic.InstructionsLoaded",
   "e": {
    "session_id": "8e86c140-05ad-4d45-a574-8bbbc7a1ad8a",
    "transcript_path": "/cfg/projects/-ws/8e86c140-05ad-4d45-a574-8bbbc7a1ad8a.jsonl",
    "cwd": "/ws",
    "prompt_id": "328bdf22-be9e-495b-88cd-c964e5ba78f7",
    "hook_event_name": "InstructionsLoaded",
    "file_path": "/ws/CLAUDE.md",
    "memory_type": "Project",
    "load_reason": "compact"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic undefined 27>"
      }
     ]
    },
    "origin": {
     "kind": "engine"
    }
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 28>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "750bad56-0cf2-4929-b3f0-50ef11534da8"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 29>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "1b17c7ec-534a-42b2-943c-a3b1ac38d43b"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 30>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "697e21d8-2378-4dc6-9623-89bef234d304"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 31>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "b05938be-2683-42c3-bf7f-4a6de5db87e2"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "assistant",
     "role": "assistant",
     "content": [
      {
       "type": "text",
       "text": "<synthetic response 32>"
      }
     ]
    },
    "door": "response",
    "origin": {
     "kind": "model",
     "model": "claude-haiku-5-5"
    },
    "uuid": "64770075-ae97-427b-b6a9-5b25bae2d219"
   }
  },
  {
   "ev": "tool.call",
   "e": {
    "command": "echo hi",
    "description": "probe",
    "tool": "Bash",
    "tool_use_id": "toolu_probe2"
   }
  },
  {
   "ev": "classic.PostToolUse",
   "e": {
    "session_id": "8e86c140-05ad-4d45-a574-8bbbc7a1ad8a",
    "transcript_path": "/cfg/projects/-ws/8e86c140-05ad-4d45-a574-8bbbc7a1ad8a.jsonl",
    "cwd": "/ws",
    "prompt_id": "328bdf22-be9e-495b-88cd-c964e5ba78f7",
    "permission_mode": "auto",
    "effort": {
     "level": "medium"
    },
    "model": "claude-haiku-5-5",
    "context_window": {
     "context_window_size": 1000000
    },
    "hook_event_name": "PostToolUse",
    "tool_name": "Bash",
    "tool_input": {
     "command": "echo hi",
     "description": "probe"
    },
    "tool_response": {
     "stdout": "hi",
     "stderr": "",
     "interrupted": false,
     "isImage": false,
     "noOutputExpected": false
    },
    "tool_use_id": "toolu_probe2",
    "duration_ms": 525
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "user",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic tool-result 33>"
      }
     ]
    },
    "door": "tool-result",
    "origin": {
     "kind": "tool",
     "tool": "Bash"
    },
    "uuid": "ab6659e2-8403-4407-be5b-ac07f03b8972"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 34>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "ef748a17-4846-4c75-bf73-e8df22f79502"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 35>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "c96d803f-5ff7-4e34-a3fe-64080316c653"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "assistant",
     "role": "assistant",
     "content": [
      {
       "type": "text",
       "text": "<synthetic response 36>"
      }
     ]
    },
    "door": "response",
    "origin": {
     "kind": "model",
     "model": "claude-haiku-5-5"
    },
    "uuid": "c201a491-2372-481c-891b-0a17be8ff5ce"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "system",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic notice 37>"
      }
     ]
    },
    "door": "notice",
    "origin": {
     "kind": "engine"
    },
    "uuid": "291bf713-c83c-42ad-8278-622de3a0e88a"
   }
  },
  {
   "ev": "classic.SubagentStop",
   "e": {
    "session_id": "8e86c140-05ad-4d45-a574-8bbbc7a1ad8a",
    "transcript_path": "/cfg/projects/-ws/8e86c140-05ad-4d45-a574-8bbbc7a1ad8a.jsonl",
    "cwd": "/ws",
    "prompt_id": "328bdf22-be9e-495b-88cd-c964e5ba78f7",
    "permission_mode": "auto",
    "agent_id": "a5847790d77a1709e",
    "agent_type": "",
    "effort": {
     "level": "medium"
    },
    "model": "claude-haiku-5-5",
    "context_window": {
     "context_window_size": 1000000
    },
    "hook_event_name": "SubagentStop",
    "stop_hook_active": false,
    "agent_transcript_path": "/cfg/projects/-ws/8e86c140-05ad-4d45-a574-8bbbc7a1ad8a/subagents/agent-a5847790d77a1709e.jsonl",
    "last_assistant_message": "<synthetic>",
    "background_tasks": [],
    "session_crons": []
   }
  },
  {
   "ev": "command.run",
   "e": {
    "command": "clear",
    "args": "",
    "origin": {
     "kind": "composer"
    },
    "presentation": {
     "isFullscreen": true,
     "columns": 123
    }
   }
  },
  {
   "ev": "session.load",
   "e": {
    "messages": []
   }
  },
  {
   "ev": "classic.SessionEnd",
   "e": {
    "session_id": "8e86c140-05ad-4d45-a574-8bbbc7a1ad8a",
    "transcript_path": "/cfg/projects/-ws/8e86c140-05ad-4d45-a574-8bbbc7a1ad8a.jsonl",
    "cwd": "/ws",
    "prompt_id": "de38da48-ce30-40f1-a877-aae36af1e86e",
    "hook_event_name": "SessionEnd",
    "reason": "clear"
   }
  },
  {
   "ev": "session.end",
   "e": {
    "reason": "clear",
    "sessionId": "8e86c140-05ad-4d45-a574-8bbbc7a1ad8a",
    "resume": {
     "id": "8e86c140-05ad-4d45-a574-8bbbc7a1ad8a"
    }
   }
  },
  {
   "ev": "classic.SessionStart",
   "e": {
    "session_id": "2dcb9c69-5d59-41bd-8735-65deaf5d4a3a",
    "transcript_path": "/cfg/projects/-ws/2dcb9c69-5d59-41bd-8735-65deaf5d4a3a.jsonl",
    "cwd": "/ws",
    "hook_event_name": "SessionStart",
    "source": "clear"
   }
  },
  {
   "ev": "session.load.result",
   "e": {
    "id": "2dcb9c69-5d59-41bd-8735-65deaf5d4a3a"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "user",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic command 38>"
      }
     ]
    },
    "door": "command",
    "origin": {
     "kind": "unclassified"
    },
    "uuid": "9d30b545-ed1c-4ab9-9dd7-b9fd3b7fc6d5"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "user",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic command 39>"
      }
     ]
    },
    "door": "command",
    "origin": {
     "kind": "unclassified"
    },
    "uuid": "5ddd228b-22cd-4c58-87f3-430f33215cdf"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "system",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic command 40>"
      }
     ]
    },
    "door": "command",
    "origin": {
     "kind": "engine"
    },
    "uuid": "e48c8f76-beb1-4a07-87e6-40ded70b492b"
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
       "text": "hello after clear"
      }
     ]
    },
    "door": "prompt",
    "origin": {
     "kind": "composer"
    },
    "uuid": "087ab204-ed86-4432-8edb-9aa3cd3297d0"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 41>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "2258ebff-525e-43be-bef9-3d422262361b"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 42>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "84975641-9121-40d1-a89e-6ec42e972001"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 43>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "66704ae3-cbc9-4fd7-bacc-71f41bdc64c8"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic undefined 44>"
      }
     ]
    },
    "origin": {
     "kind": "engine"
    }
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic undefined 45>"
      }
     ]
    },
    "origin": {
     "kind": "engine"
    }
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 46>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "752c51e4-38a9-48ce-aece-e72bc83e3c11"
   }
  },
  {
   "ev": "classic.InstructionsLoaded",
   "e": {
    "session_id": "2dcb9c69-5d59-41bd-8735-65deaf5d4a3a",
    "transcript_path": "/cfg/projects/-ws/2dcb9c69-5d59-41bd-8735-65deaf5d4a3a.jsonl",
    "cwd": "/ws",
    "prompt_id": "f0c61150-0716-4e2c-9903-8b872bce3a51",
    "hook_event_name": "InstructionsLoaded",
    "file_path": "/home/p/.claude/CLAUDE.md",
    "memory_type": "Project",
    "load_reason": "session_start"
   }
  },
  {
   "ev": "classic.InstructionsLoaded",
   "e": {
    "session_id": "2dcb9c69-5d59-41bd-8735-65deaf5d4a3a",
    "transcript_path": "/cfg/projects/-ws/2dcb9c69-5d59-41bd-8735-65deaf5d4a3a.jsonl",
    "cwd": "/ws",
    "prompt_id": "f0c61150-0716-4e2c-9903-8b872bce3a51",
    "hook_event_name": "InstructionsLoaded",
    "file_path": "/ws/CLAUDE.md",
    "memory_type": "Project",
    "load_reason": "session_start"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic undefined 47>"
      }
     ]
    },
    "origin": {
     "kind": "engine"
    }
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 48>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "24d3aab7-3883-47b2-a4d4-ae08a4790457"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 49>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "d364ea7f-3e86-4cb6-85af-e34eb3b9bfa1"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 50>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "6e0c9248-a7c2-449b-b481-bcfed0c6f302"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 51>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "3547e55a-32e4-4834-accc-5314e2c5ee38"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "assistant",
     "role": "assistant",
     "content": [
      {
       "type": "text",
       "text": "<synthetic response 52>"
      }
     ]
    },
    "door": "response",
    "origin": {
     "kind": "model",
     "model": "claude-haiku-5-5"
    },
    "uuid": "03869a17-cf34-43be-9f0d-fd1ce8ca7c66"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "attachment",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic attachment 53>"
      }
     ]
    },
    "door": "attachment",
    "origin": {
     "kind": "engine"
    },
    "uuid": "e498a5d8-33dd-4d7f-8299-1a29a59ebe02"
   }
  },
  {
   "ev": "session.append",
   "synthetic": "text replaced",
   "e": {
    "message": {
     "type": "system",
     "role": "user",
     "content": [
      {
       "type": "text",
       "text": "<synthetic notice 54>"
      }
     ]
    },
    "door": "notice",
    "origin": {
     "kind": "engine"
    },
    "uuid": "403ba729-e58a-425f-95c3-5fd67d4a3695"
   }
  }
 ]
}
