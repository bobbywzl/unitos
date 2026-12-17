import { DEFAULT_THINKING, type Thinking } from "@/lib/assistant/thinking";

/** The thinking an assistant request names (SPEC.md §7): always Auto. The
    assistant decides how hard to think from the message. */
export function useThinking(): Thinking {
  return DEFAULT_THINKING;
}
