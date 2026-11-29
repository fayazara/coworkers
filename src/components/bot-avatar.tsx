import { RobotHead } from "robot-heads"
import type { RobotHeadState } from "robot-heads"
import { useStillRobots } from "@/lib/robot-motion"
import { BOT_AVATARS, BOT_AVATAR_LOOKS } from "@/lib/types"
import type { BotAvatarKind, BotStatus } from "@/lib/types"

interface BotAvatarProps {
  avatar: BotAvatarKind
  size?: number
  status?: BotStatus
  /** Follow the pointer and hop on click. Off for small inline avatars. */
  interactive?: boolean
  /** A moment that beats the status, like waking up or being renamed. */
  state?: RobotHeadState
  /** Draw one still frame and leave the shared animation loop. */
  paused?: boolean
  /** Show the antenna. Only big heads have room for it. */
  antenna?: boolean
  className?: string
}

const STATE_FOR_STATUS: Record<BotStatus, RobotHeadState> = {
  idle: "idle",
  thinking: "thinking",
  working: "working",
  action_needed: "listening",
}

function hash(value: string) {
  let h = 0
  for (let i = 0; i < value.length; i++) h = (h * 31 + value.charCodeAt(i)) | 0
  return Math.abs(h)
}

/** A bot's face. Its LED screen and motion follow the bot's status. */
export function BotAvatar({
  avatar,
  size = 44,
  status = "idle",
  interactive = false,
  state,
  paused,
  antenna = false,
  className,
}: BotAvatarProps) {
  const still = useStillRobots()
  const h = hash(avatar)
  // Bots created before robot-heads stored other avatar names; give them a
  // stable look instead.
  const look =
    (
      BOT_AVATAR_LOOKS as Partial<
        Record<string, (typeof BOT_AVATAR_LOOKS)[BotAvatarKind]>
      >
    )[avatar] ?? BOT_AVATAR_LOOKS[BOT_AVATARS[h % BOT_AVATARS.length]]
  return (
    <RobotHead
      shape={look.shape}
      color={look.color}
      state={state ?? STATE_FOR_STATUS[status]}
      paused={paused}
      static={still}
      size={size}
      interactive={interactive && !still}
      floorShadow={size >= 56}
      antenna={antenna}
      seed={(h % 1000) / 1000}
      // Decorative: the bot's name and status are always in text beside it.
      aria-hidden="true"
      className={className}
      style={{ flexShrink: 0 }}
    />
  )
}
