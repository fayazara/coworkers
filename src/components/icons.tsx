import { HugeiconsIcon } from "@hugeicons/react"
import {
  Add01Icon as Add,
  Alert02Icon as Alert,
  InformationCircleIcon as Information,
  AppWindowIcon as AppWindow,
  ArrowDown01Icon as ChevronDown,
  ArrowLeft02Icon as ArrowLeft,
  ArrowRight01Icon as ChevronRight,
  ArrowRight02Icon as ArrowRight,
  ArrowUp02Icon as ArrowUp,
  ArrowTurnBackwardIcon as ArrowTurnBackward,
  Attachment01Icon as Attachment,
  BookOpen01Icon as BookOpen,
  BotIcon as Bot,
  Cancel01Icon as Cancel,
  Clock01Icon as Clock,
  ComputerTerminal01Icon as Terminal,
  Copy01Icon as Copy,
  AiBrowserIcon as AiBrowser,
  Delete02Icon as Delete,
  Brain02Icon as Brain,
  Calendar03Icon as Calendar,
  FileEditIcon as FileEdit,
  Message01Icon as Message,
  Download04Icon as Download,
  AlignBoxTopLeftIcon as File,
  FileZipIcon as FileZip,
  Globe02Icon as Globe,
  Image01Icon as Image,
  InboxCheckIcon as InboxCheck,
  InboxIcon as Inbox,
  Home04Icon as Home,
  LockIcon as Lock,
  Pdf01Icon as Pdf,
  WebDesign01Icon as WebDesign,
  LeftToRightListBulletIcon as ListBullet,
  LinkSquare02Icon as LinkSquare,
  Mail01Icon as Mail,
  Notification01Icon as Notification,
  Notification03Icon as NotificationRinging,
  NotificationOff01Icon as NotificationOff,
  Plug01Icon as Plug,
  PowerIcon as Power,
  Refresh01Icon as Refresh,
  RepeatIcon as Repeat,
  Search01Icon as Search,
  SearchList02Icon as SearchList,
  Settings03Icon as Settings,
  StopIcon as Stop,
  TeachingIcon as Teaching,
  Tick02Icon as Tick,
  ViewIcon as View,
  WebhookIcon as Webhook,
  WorkflowIcon as Workflow,
  PlayIcon as Play,
  SunMoonIcon as Appearance,
  MonitorIcon as Monitor,
  Moon02Icon as Moon,
  Sun01Icon as Sun,
  ArrowLeft01Icon as ChevronLeft,
  CheckmarkCircle02Icon as CheckCircle,
  MinusSignIcon as Minus,
  ShoppingBag01Icon as ShoppingBag,
  StarIcon as Star,
  AiChipIcon as AiChip,
  Coins01Icon as Coins,
} from "@hugeicons/core-free-icons"
import type { HugeiconsProps, IconSvgElement } from "@hugeicons/react"

export type IconProps = Omit<HugeiconsProps, "icon" | "ref">

/**
 * Every icon in the app comes from Hugeicons (rounded strokes to match the
 * rounded UI). Icons default to 1em so they follow the surrounding text and
 * Kumo's button sizing.
 *
 * Strokes are a true 1.5px on screen at every size (see `.hi` in
 * styles.css). Hugeicons draw 1.5 on a 24px grid, so a 16px icon would
 * otherwise get a 1px hairline and a 20px one 1.25px.
 */
function icon(svg: IconSvgElement, name: string) {
  function Icon({ size = "1em", className = "", ...props }: IconProps) {
    return (
      <HugeiconsIcon
        icon={svg}
        size={size}
        className={`hi ${className}`}
        {...props}
      />
    )
  }
  Icon.displayName = name
  return Icon
}

export const AppWindowIcon = icon(AppWindow, "AppWindowIcon")
export const AppearanceIcon = icon(Appearance, "AppearanceIcon")
export const MonitorIcon = icon(Monitor, "MonitorIcon")
export const MoonIcon = icon(Moon, "MoonIcon")
export const SunIcon = icon(Sun, "SunIcon")
export const ArrowClockwiseIcon = icon(Refresh, "ArrowClockwiseIcon")
export const ArrowLeftIcon = icon(ArrowLeft, "ArrowLeftIcon")
export const ArrowRightIcon = icon(ArrowRight, "ArrowRightIcon")
export const ArrowSquareOutIcon = icon(LinkSquare, "ArrowSquareOutIcon")
export const ArrowUpIcon = icon(ArrowUp, "ArrowUpIcon")
export const ArrowsClockwiseIcon = icon(Repeat, "ArrowsClockwiseIcon")
export const BellIcon = icon(Notification, "BellIcon")
export const BellRingingIcon = icon(NotificationRinging, "BellRingingIcon")
export const BellSlashIcon = icon(NotificationOff, "BellSlashIcon")
export const BrainIcon = icon(Brain, "BrainIcon")
export const AiChipIcon = icon(AiChip, "AiChipIcon")
export const CoinsIcon = icon(Coins, "CoinsIcon")
export const CalendarIcon = icon(Calendar, "CalendarIcon")
export const BotIcon = icon(Bot, "BotIcon")
export const BookOpenTextIcon = icon(BookOpen, "BookOpenTextIcon")
export const CaretDownIcon = icon(ChevronDown, "CaretDownIcon")
export const CaretLeftIcon = icon(ChevronLeft, "CaretLeftIcon")
export const CaretRightIcon = icon(ChevronRight, "CaretRightIcon")
export const ChalkboardTeacherIcon = icon(Teaching, "ChalkboardTeacherIcon")
export const CheckIcon = icon(Tick, "CheckIcon")
export const CheckCircleIcon = icon(CheckCircle, "CheckCircleIcon")
export const ClockIcon = icon(Clock, "ClockIcon")
export const CopyIcon = icon(Copy, "CopyIcon")
export const ReplyIcon = icon(ArrowTurnBackward, "ReplyIcon")
export const DownloadIcon = icon(Download, "DownloadIcon")
export const FileEditIcon = icon(FileEdit, "FileEditIcon")
export const FileIcon = icon(File, "FileIcon")
export const FilePdfIcon = icon(Pdf, "FilePdfIcon")
export const FileZipIcon = icon(FileZip, "FileZipIcon")
export const CrawlIcon = icon(WebDesign, "CrawlIcon")
export const EnvelopeSimpleIcon = icon(Mail, "EnvelopeSimpleIcon")
export const EyeIcon = icon(View, "EyeIcon")
export const GearSixIcon = icon(Settings, "GearSixIcon")
export const GlobeIcon = icon(Globe, "GlobeIcon")
export const ImageIcon = icon(Image, "ImageIcon")
export const InboxIcon = icon(Inbox, "InboxIcon")
export const HomeIcon = icon(Home, "HomeIcon")
export const InboxCheckIcon = icon(InboxCheck, "InboxCheckIcon")
export const LockIcon = icon(Lock, "LockIcon")
export const ListBulletsIcon = icon(ListBullet, "ListBulletsIcon")
export const MessageIcon = icon(Message, "MessageIcon")
export const MinusIcon = icon(Minus, "MinusIcon")
export const MagnifyingGlassIcon = icon(Search, "MagnifyingGlassIcon")
export const SearchListIcon = icon(SearchList, "SearchListIcon")
export const ComputerIcon = icon(AiBrowser, "ComputerIcon")
export const PaperclipIcon = icon(Attachment, "PaperclipIcon")
export const PlugsConnectedIcon = icon(Plug, "PlugsConnectedIcon")
export const PipelineIcon = icon(Workflow, "PipelineIcon")
export const PlayIcon = icon(Play, "PlayIcon")
export const PlusIcon = icon(Add, "PlusIcon")
export const PowerIcon = icon(Power, "PowerIcon")
export const ShoppingBagIcon = icon(ShoppingBag, "ShoppingBagIcon")

/**
 * Hugeicons' PanelLeft, drawn by hand so its inner bar can move: open, it
 * marks the sidebar's edge; closed, it slides into the left wall and fades,
 * on the sidebar's own timing (`.sidebar-icon` in styles.css).
 */
export function SidebarToggleIcon({
  open,
  size = "1em",
  className = "",
}: {
  open: boolean
  size?: number | string
  className?: string
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      aria-hidden
      className={`hi sidebar-icon ${className}`}
      data-open={open}
    >
      <path d="M13 3H11C7.22876 3 5.34315 3 4.17157 4.17157C3 5.34315 3 7.22876 3 11V13C3 16.7712 3 18.6569 4.17157 19.8284C5.34315 21 7.22876 21 11 21H13C16.7712 21 18.6569 21 19.8284 19.8284C21 18.6569 21 16.7712 21 13V11C21 7.22876 21 5.34315 19.8284 4.17157C18.6569 3 16.7712 3 13 3Z" />
      <path className="sidebar-icon-bar" d="M8.5 7.5V16.5" />
    </svg>
  )
}
export const StarIcon = icon(Star, "StarIcon")
export const StopIcon = icon(Stop, "StopIcon")
export const TerminalIcon = icon(Terminal, "TerminalIcon")
export const TrashIcon = icon(Delete, "TrashIcon")
export const WarningIcon = icon(Alert, "WarningIcon")
export const InfoIcon = icon(Information, "InfoIcon")
export const WebhooksLogoIcon = icon(Webhook, "WebhooksLogoIcon")
export const XIcon = icon(Cancel, "XIcon")

/** Filled badge; the check is a cut-out, so the background shows through. */
export function VerifiedIcon({
  size = 16,
  className,
}: {
  size?: number | string
  className?: string
}) {
  return (
    <svg
      viewBox="0 0 22 22"
      width={size}
      height={size}
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M20.396 11c-.018-.646-.215-1.275-.57-1.816-.354-.54-.852-.972-1.438-1.246.223-.607.27-1.264.14-1.897-.131-.634-.437-1.218-.882-1.687-.47-.445-1.053-.75-1.687-.882-.633-.13-1.29-.083-1.897.14-.273-.587-.704-1.086-1.245-1.44S11.647 1.62 11 1.604c-.646.017-1.273.213-1.813.568s-.969.854-1.24 1.44c-.608-.223-1.267-.272-1.902-.14-.635.13-1.22.436-1.69.882-.445.47-.749 1.055-.878 1.688-.13.633-.08 1.29.144 1.896-.587.274-1.087.705-1.443 1.245-.356.54-.555 1.17-.574 1.817.02.647.218 1.276.574 1.817.356.54.856.972 1.443 1.245-.224.606-.274 1.263-.144 1.896.13.634.433 1.218.877 1.688.47.443 1.054.747 1.687.878.633.132 1.29.084 1.897-.136.274.586.705 1.084 1.246 1.439.54.354 1.17.551 1.816.569.647-.016 1.276-.213 1.817-.567s.972-.854 1.245-1.44c.604.239 1.266.296 1.903.164.636-.132 1.22-.447 1.68-.907.46-.46.776-1.044.908-1.681s.075-1.299-.165-1.903c.586-.274 1.084-.705 1.439-1.246.354-.54.551-1.17.569-1.816zM9.662 14.85l-3.429-3.428 1.293-1.302 2.072 2.072 4.4-4.794 1.347 1.246z" />
    </svg>
  )
}
