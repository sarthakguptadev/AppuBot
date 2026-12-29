/**
 * App-wide icon set: Lucide (https://lucide.dev), its shapes from the `lucide` package, drawn by `createIcon`. An
 * export named for its use (Library) or whose lucide namesake means something else takes the icon that fits.
 * Props follow lucide's API (`size`, `strokeWidth`, `color`, `className`, any SVG attribute).
 */
import { createElement, forwardRef, useId, type ForwardRefExoticComponent, type RefAttributes, type SVGProps } from 'react';
import * as lucide from 'lucide';
import { mergeIconParts, type IconNode } from './iconParts';

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'ref'> {
  size?: number | string;
  strokeWidth?: number;
  absoluteStrokeWidth?: boolean;
  color?: string;
}

/** A renderable icon component. */
export type IconComponent = ForwardRefExoticComponent<IconProps & RefAttributes<SVGSVGElement>>;
/** Kept so older call sites typed with lucide's name still compile. */
export type LucideIcon = IconComponent;

/** The line width, in the 24-unit box, of icons larger than the interface's. */
export const ICON_STROKE = 1.8;
/** Line width in CSS px of icons up to 24px, so they all read with one weight. */
export const UI_LINE_PX = 1.5;

/** `mirror`: an arrow that points the way the text reads, drawn flipped in right-to-left languages (index.css). */
export function createIcon(icon: IconNode, displayName: string, mirror = false): IconComponent {
  // one path wherever the parts' fills allow, so a see-through colour lands once where they cross (iconParts.ts)
  const parts = mergeIconParts(icon);
  const C = forwardRef<SVGSVGElement, IconProps>(function LucideIcon(
    { size = 24, strokeWidth, absoluteStrokeWidth, color = 'currentColor', ...rest },
    ref,
  ) {
    // UI-sized icons: an even size and the same 1.5px line everywhere. At odd sizes (15, 17…) the 24-unit paths land
    // between pixels, so some icons rendered heavier than others; a line that scales with size did the same.
    const n = Number(size);
    const ui = Number.isFinite(n) && n <= 24;
    const px = ui && n % 2 ? n + 1 : size;
    const sw0 = strokeWidth ?? (ui ? (UI_LINE_PX * 24) / Number(px) : ICON_STROKE);
    const sw = absoluteStrokeWidth ? (Number(sw0) * 24) / Number(px) : Number(sw0);
    // one id per icon on screen, in letters a `url(#…)` takes as they are
    const maskId = `ic${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
    return (
      <svg
        ref={ref}
        xmlns="http://www.w3.org/2000/svg"
        width={px}
        height={px}
        viewBox="0 0 24 24"
        fill="none"
        strokeWidth={sw}
        strokeLinecap="round"
        strokeLinejoin="round"
        color={color}
        aria-hidden={rest['aria-label'] ? undefined : true}
        data-rtl-mirror={mirror || undefined}
        {...rest}
      >
        {parts.length === 1
          ? parts.map((p) => createElement('path', { key: 0, d: p.d, stroke: 'currentColor', ...(p.fill ? { fill: p.fill } : {}) }))
          : (
            // an outline and its filled dots can't share a path (a palette's colours): they are drawn white into a
            // mask and the colour is painted once through it, so a see-through colour never doubles where they cross
            <>
              <mask id={maskId} maskUnits="userSpaceOnUse" x={-2} y={-2} width={28} height={28}>
                {parts.map((p, i) => createElement('path', { key: i, d: p.d, stroke: '#fff', fill: p.fill ? '#fff' : 'none' }))}
              </mask>
              <rect x={-2} y={-2} width={28} height={28} stroke="none" fill="currentColor" mask={`url(#${maskId})`} />
            </>
          )}
      </svg>
    );
  });
  C.displayName = displayName;
  return C;
}

/* ---------- chrome & navigation ---------- */
export const Settings = createIcon(lucide.Settings, 'Settings');
export const Search = createIcon(lucide.Search, 'Search');
export const Smile = createIcon(lucide.FaceSlightlySmiling, 'Smile');
export const MoreHorizontal = createIcon(lucide.Ellipsis, 'MoreHorizontal');
export const Reply = createIcon(lucide.Reply, 'Reply', true);
export const GripVertical = createIcon(lucide.GripVertical, 'GripVertical');
export const ChevronDown = createIcon(lucide.ChevronDown, 'ChevronDown');
export const ChevronUp = createIcon(lucide.ChevronUp, 'ChevronUp');
export const ChevronLeft = createIcon(lucide.ChevronLeft, 'ChevronLeft');
export const ChevronRight = createIcon(lucide.ChevronRight, 'ChevronRight');
export const ChevronsUpDown = createIcon(lucide.ChevronsUpDown, 'ChevronsUpDown');
export const ArrowLeft = createIcon(lucide.ArrowLeft, 'ArrowLeft', true);
export const ArrowRight = createIcon(lucide.ArrowRight, 'ArrowRight', true);
export const ArrowUp = createIcon(lucide.ArrowUp, 'ArrowUp');
export const ArrowDown = createIcon(lucide.ArrowDown, 'ArrowDown');
export const ArrowUpRight = createIcon(lucide.ArrowUpRight, 'ArrowUpRight', true);
export const ExternalLink = createIcon(lucide.ExternalLink, 'ExternalLink');
export const RefreshCw = createIcon(lucide.RefreshCw, 'RefreshCw');
export const Dice = createIcon(lucide.Dices, 'Dice');
export const RotateCcw = createIcon(lucide.RotateCcw, 'RotateCcw');
export const RotateCw = createIcon(lucide.RotateCw, 'RotateCw');
export const LogIn = createIcon(lucide.LogIn, 'LogIn');
export const LogOut = createIcon(lucide.LogOut, 'LogOut');

/* ---------- actions ---------- */
export const Plus = createIcon(lucide.Plus, 'Plus');
export const CheckCheck = createIcon(lucide.CheckCheck, 'CheckCheck');
export const X = createIcon(lucide.X, 'X');
export const Check = createIcon(lucide.Check, 'Check');
export const Copy = createIcon(lucide.Copy, 'Copy');
export const CopyPlus = createIcon(lucide.CopyPlus, 'CopyPlus');
export const Link = createIcon(lucide.Link, 'Link');
export const Quote = createIcon(lucide.Quote, 'Quote');
export const Code = createIcon(lucide.Code, 'Code');
export const WrapText = createIcon(lucide.TextWrap, 'WrapText');
export const Trash2 = createIcon(lucide.Trash, 'Trash2');
export const Archive = createIcon(lucide.ArchiveArrowDown, 'Archive');
export const Unarchive = createIcon(lucide.ArchiveArrowUp, 'Unarchive');
export const Download = createIcon(lucide.Download, 'Download');
export const Upload = createIcon(lucide.Upload, 'Upload');
export const ClipboardCopy = createIcon(lucide.ClipboardCopy, 'ClipboardCopy');
export const ClipboardPaste = createIcon(lucide.ClipboardPaste, 'ClipboardPaste');
export const Pencil = createIcon(lucide.Pencil, 'Pencil');
export const Eye = createIcon(lucide.Eye, 'Eye');
export const EyeClosed = createIcon(lucide.EyeClosed, 'EyeClosed');
export const EyeOff = createIcon(lucide.EyeOff, 'EyeOff');
export const PenLine = createIcon(lucide.PenLine, 'PenLine');
export const SquarePen = createIcon(lucide.SquarePen, 'SquarePen');
export const Send = createIcon(lucide.Send, 'Send');
export const Paperclip = createIcon(lucide.Paperclip, 'Paperclip');
export const Mic = createIcon(lucide.Mic, 'Mic');
export const MicOff = createIcon(lucide.MicOff, 'MicOff');
export const PhoneOff = createIcon(lucide.PhoneOff, 'PhoneOff');
export const AudioLines = createIcon(lucide.AudioLines, 'AudioLines');
export const Play = createIcon(lucide.Play, 'Play');
export const Pause = createIcon(lucide.Pause, 'Pause');
export const VolumeHigh = createIcon(lucide.Volume2, 'VolumeHigh');
export const VolumeOff = createIcon(lucide.VolumeOff, 'VolumeOff');
export const Square = createIcon(lucide.Square, 'Square');
export const Stop = createIcon(lucide.Square, 'Stop');
export const Pin = createIcon(lucide.Pin, 'Pin');
export const PinOff = createIcon(lucide.PinOff, 'PinOff');
export const AppWindow = createIcon(lucide.AppWindow, 'AppWindow');
/** outlined; filled with `fill-current` on its paths (a favourite) */
export const Star = createIcon(lucide.Star, 'Star');
export const Wand2 = createIcon(lucide.WandSparkles, 'Wand2');
export const Sparkles = createIcon(lucide.Sparkles, 'Sparkles');
export const Zap = createIcon(lucide.Zap, 'Zap');
export const Workflow = createIcon(lucide.Workflow, 'Workflow');
// a tab's menu: close the tabs to its right
export const ArrowRightToLine = createIcon(lucide.ArrowRightToLine, 'ArrowRightToLine', true);
// the Workflows page: a step that waits, one that waits for an OK, and a dry run
export const Hourglass = createIcon(lucide.Hourglass, 'Hourglass');
export const Waypoints = createIcon(lucide.Waypoints, 'Waypoints');
/** the Marketplace (its page in the rail) */
export const Store = createIcon(lucide.Store, 'Store');
export const Group = createIcon(lucide.Group, 'Group');
export const Ungroup = createIcon(lucide.Ungroup, 'Ungroup');
export const BringToFront = createIcon(lucide.BringToFront, 'BringToFront');
export const SendToBack = createIcon(lucide.SendToBack, 'SendToBack');
export const ChevronsDownUp = createIcon(lucide.ChevronsDownUp, 'ChevronsDownUp');
export const MessageSquareText = createIcon(lucide.MessageSquareText, 'MessageSquareText');
export const Split = createIcon(lucide.Split, 'Split');
export const UserCheck = createIcon(lucide.UserCheck, 'UserCheck');
export const MousePointer2 = createIcon(lucide.MousePointer2, 'MousePointer2');
export const StickyNote = createIcon(lucide.StickyNote, 'StickyNote');
export const Shapes = createIcon(lucide.Shapes, 'Shapes');
export const Type = createIcon(lucide.Type, 'Type');
export const Undo2 = createIcon(lucide.Undo2, 'Undo2');
export const Redo2 = createIcon(lucide.Redo2, 'Redo2');
export const MapIcon = createIcon(lucide.Map, 'Map');
export const Scan = createIcon(lucide.Scan, 'Scan');
export const History = createIcon(lucide.RotateCcwClock, 'History');
export const Braces = createIcon(lucide.Braces, 'Braces');
export const LayoutGrid = createIcon(lucide.LayoutGrid, 'LayoutGrid');
export const PauseCircle = createIcon(lucide.CirclePause, 'PauseCircle');
export const Tidy = createIcon(lucide.Network, 'Tidy');
export const FitView = createIcon(lucide.Scan, 'FitView');
/** text, as a value's type: a serifed T */
export const TextType = createIcon(lucide.Type, 'TextType');
export const Lock = createIcon(lucide.Lock, 'Lock');
export const Unlock = createIcon(lucide.LockOpen, 'Unlock');
export const ThumbsUp = createIcon(lucide.ThumbsUp, 'ThumbsUp');
export const FlaskConical = createIcon(lucide.FlaskConical, 'FlaskConical');
export const SlidersHorizontal = createIcon(lucide.SlidersHorizontal, 'SlidersHorizontal');
export const Plug = createIcon(lucide.Plug, 'Plug');
/** apps (Settings › Apps and its search results, the sidebar's Connect apps, the palette's action, the cloud welcome's row): three squares and a +, the owner's pick (2026-11-27) */
export const AppsAdd = createIcon(lucide.LayoutGridPlus, 'AppsAdd');
// the Dashboard page: four tiles, a tall and a short one in each column (Connect apps is three and a plus)
export const SidebarLeft = createIcon(lucide.PanelLeft, 'SidebarLeft');
export const SidebarRight = createIcon(lucide.PanelRight, 'SidebarRight');
export const LayoutDashboard = createIcon(lucide.LayoutDashboard, 'LayoutDashboard');
// the Library page: files stacked on one another (it lists the files shared in chats)
export const Library = createIcon(lucide.Files, 'Library');
// the Library's views: tiles each as tall as its picture, even tiles (LayoutGrid), rows
export const LayoutMasonry = createIcon(lucide.LayoutDashboard, 'LayoutMasonry');
export const LayoutList = createIcon(lucide.LayoutList, 'LayoutList');
// the Planning page: a calendar's page
export const Calendar = createIcon(lucide.Calendar, 'Calendar');
export const CircleArrowUp = createIcon(lucide.CircleArrowUp, 'CircleArrowUp');
export const Headset = createIcon(lucide.Headset, 'Headset');
export const ToggleLeft = createIcon(lucide.ToggleRight, 'ToggleLeft');
export const Wrench = createIcon(lucide.Wrench, 'Wrench');
export const BarChart3 = createIcon(lucide.ChartColumn, 'BarChart3');
/** Usage: an area chart on its axes */
export const ChartArea = createIcon(lucide.ChartArea, 'ChartArea');
/** plan limits: a gauge */
export const Gauge = createIcon(lucide.Gauge, 'Gauge');

/* ---------- status ---------- */
export const Info = createIcon(lucide.Info, 'Info');
export const AlertCircle = createIcon(lucide.CircleExclamationPoint, 'AlertCircle');
export const Bug = createIcon(lucide.Bug, 'Bug');
export const AlertTriangle = createIcon(lucide.TriangleExclamationPoint, 'AlertTriangle');
export const CheckCircle2 = createIcon(lucide.CircleCheck, 'CheckCircle2');
export const CircleCheck = CheckCircle2;
export const XCircle = createIcon(lucide.CircleX, 'XCircle');
export const ShieldCheck = createIcon(lucide.ShieldCheck, 'ShieldCheck');
export const ShieldAlert = createIcon(lucide.ShieldExclamationPoint, 'ShieldAlert');
export const ShieldQuestion = createIcon(lucide.ShieldQuestionMark, 'ShieldQuestion');
export const KeyRound = createIcon(lucide.KeyRound, 'KeyRound');
export const WifiOff = createIcon(lucide.WifiOff, 'WifiOff');
export const Wifi = createIcon(lucide.Wifi, 'Wifi');
export const Bell = createIcon(lucide.Bell, 'Bell');
export const Clock = createIcon(lucide.Clock, 'Clock');
export const AlarmClock = createIcon(lucide.AlarmClock, 'AlarmClock');

/* ---------- things ---------- */
// File is the blank folded page (the work rows' file reads); FileText has lines
export const File = createIcon(lucide.File, 'File');
export const FileText = createIcon(lucide.FileText, 'FileText');
// a file's type, as the Library shows it on a file without a picture
export const FilePdf = createIcon(lucide.FileText, 'FilePdf');
export const FileMusic = createIcon(lucide.FileMusic, 'FileMusic');
export const FileVideo = createIcon(lucide.FilePlay, 'FileVideo');
export const FileImage = createIcon(lucide.FileImage, 'FileImage');
export const FileSpreadsheet = createIcon(lucide.FileSpreadsheet, 'FileSpreadsheet');
export const FileSlides = createIcon(lucide.FileChartColumn, 'FileSlides');
export const FileCode = createIcon(lucide.FileCode, 'FileCode');
export const FileArchive = createIcon(lucide.FileArchive, 'FileArchive');
export const FileMarkdown = createIcon(lucide.FileType, 'FileMarkdown');
export const FileLines = createIcon(lucide.FileText, 'FileLines');
export const Music = createIcon(lucide.Music, 'Music');
export const Video = createIcon(lucide.Video, 'Video');
export const FileEdit = createIcon(lucide.FilePen, 'FileEdit');
export const FolderOpen = createIcon(lucide.FolderOpen, 'FolderOpen');
export const Folder = createIcon(lucide.Folder, 'Folder');
export const FolderPlus = createIcon(lucide.FolderPlus, 'FolderPlus');
export const FolderMinus = createIcon(lucide.FolderMinus, 'FolderMinus');
export const FolderSearch = createIcon(lucide.FolderSearch, 'FolderSearch');
export const FolderInput = createIcon(lucide.FolderInput, 'FolderInput');
export const Inbox = createIcon(lucide.Inbox, 'Inbox');
export const Unavailable = createIcon(lucide.Ban, 'Unavailable');
export const Globe = createIcon(lucide.Globe, 'Globe');
export const GlobeSimple = createIcon(lucide.Globe, 'GlobeSimple');
export const ImageIcon = createIcon(lucide.Image, 'ImageIcon');
export const Image = ImageIcon;
export const BookOpen = createIcon(lucide.BookOpen, 'BookOpen');
export const Brain = createIcon(lucide.Brain, 'Brain');
export const Terminal = createIcon(lucide.Terminal, 'Terminal');
export const SquareTerminal = createIcon(lucide.SquareTerminal, 'SquareTerminal');
export const Hammer = createIcon(lucide.Hammer, 'Hammer');
export const Blocks = createIcon(lucide.Puzzle, 'Blocks');
export const CalendarClock = createIcon(lucide.CalendarClock, 'CalendarClock');
export const Target = createIcon(lucide.Target, 'Target');
export const Repeat = createIcon(lucide.Repeat, 'Repeat');
export const ListChecks = createIcon(lucide.ListChecks, 'ListChecks');
export const Hash = createIcon(lucide.Hash, 'Hash');
export const CircleDot = createIcon(lucide.CircleDot, 'CircleDot');
export const ListBullets = createIcon(lucide.List, 'ListBullets');
export const Decimal = createIcon(lucide.DecimalsArrowRight, 'Decimal');
export const StepUnknown = createIcon(lucide.Package, 'StepUnknown');
export const MessageSquare = createIcon(lucide.MessageSquare, 'MessageSquare');
export const MessageCircle = createIcon(lucide.MessageCircle, 'MessageCircle');
export const Mail = createIcon(lucide.Mail, 'Mail');
export const GraduationCap = createIcon(lucide.GraduationCap, 'GraduationCap');
export const HardDrive = createIcon(lucide.HardDrive, 'HardDrive');
// the computer's processor and memory (the Usage page's machine meter)
export const Cpu = createIcon(lucide.Cpu, 'Cpu');
export const MemoryStick = createIcon(lucide.MemoryStick, 'MemoryStick');
// clearing out what is no longer needed (Settings › Storage's Clean up now)
export const Eraser = createIcon(lucide.BrushCleaning, 'Eraser');
// the Workflows board's drawing: the pen, the marker and the eraser, text formatting, a note's author
export const PenTool = createIcon(lucide.Pen, 'PenTool');
export const Highlighter = createIcon(lucide.Highlighter, 'Highlighter');
export const InkEraser = createIcon(lucide.Eraser, 'InkEraser');
export const Bold = createIcon(lucide.LetterB, 'Bold');
export const AlignLeft = createIcon(lucide.TextAlignStart, 'AlignLeft');
export const AlignCenter = createIcon(lucide.TextAlignCenter, 'AlignCenter');
export const AlignRight = createIcon(lucide.TextAlignEnd, 'AlignRight');
export const AlignJustify = createIcon(lucide.TextAlignJustify, 'AlignJustify');
export const UserPen = createIcon(lucide.UserPen, 'UserPen');
/** a bot's head, our own drawing on Lucide's grid: bots in general (the rail's tab, Settings › Bots); a bot itself is its avatar */
export const Bot = createIcon([
  ['rect', { x: 3, y: 8, width: 18, height: 12.5, rx: 6 }],
  ['path', { d: 'M12 8V5' }],
  ['circle', { cx: 12, cy: 3.1, r: .9, fill: 'currentColor' }],
  ['path', { d: 'M9 13v2.5M15 13v2.5' }],
], 'Bot');
export const CreditCard = createIcon(lucide.CreditCard, 'CreditCard');
export const Contact = createIcon(lucide.Contact, 'Contact');
export const LockKeyhole = createIcon(lucide.LockKeyhole, 'LockKeyhole');
export const Accessibility = createIcon(lucide.CirclePersonArmsSpread, 'Accessibility');
/** macOS's own Accessibility mark (a person, arms out), for pictures of System Settings */
export const AccessibilityPerson = createIcon(lucide.PersonArmsSpread, 'AccessibilityPerson');
export const Hand = createIcon(lucide.Pointer, 'Hand');
/** an open hand: the board's pan tool */
export const OpenHand = createIcon(lucide.Hand, 'OpenHand');
export const MousePointerClick = createIcon(lucide.MousePointerClick, 'MousePointerClick');
/** Computer use: the pointer a bot drives */
export const ComputerUse = createIcon(lucide.MousePointer2, 'ComputerUse');
export const QrCode = createIcon(lucide.QrCode, 'QrCode');
/** Telegram's paper plane: Lucide has no brands */
export const Telegram = createIcon([['path', { d: 'M11.9854 15.4083L15.2268 19.0936C16.4277 20.4589 17.0282 21.1416 17.6567 20.9754C18.2852 20.8092 18.5008 19.9108 18.9318 18.1138L21.3229 8.1459C21.9868 5.37832 22.3187 3.99454 21.5808 3.312C20.843 2.62947 19.564 3.13725 17.0061 4.15282L5.13876 8.86449C3.09293 9.67674 2.07001 10.0829 2.00507 10.7808C1.99842 10.8522 1.99831 10.9241 2.00474 10.9955C2.06754 11.6937 3.08921 12.1033 5.13255 12.9223C6.05838 13.2934 6.5213 13.479 6.8532 13.8344C6.89052 13.8743 6.9264 13.9157 6.96078 13.9584C7.26658 14.3384 7.39709 14.8371 7.65808 15.8344L8.14653 17.701C8.4005 18.6715 8.52749 19.1568 8.86008 19.223C9.19267 19.2891 9.48225 18.8867 10.0614 18.0819L11.9854 15.4083ZM11.9854 15.4083L11.6676 15.0771C11.3059 14.7001 11.1251 14.5117 11.1251 14.2775C11.1251 14.0433 11.3059 13.8548 11.6676 13.4778L15.2406 9.75409' }]], 'Telegram');
export const Lightbulb = createIcon(lucide.Lightbulb, 'Lightbulb');
export const Keyboard = createIcon(lucide.Keyboard, 'Keyboard');

/* ---------- devices ---------- */
export const Laptop = createIcon(lucide.Laptop, 'Laptop');
export const Monitor = createIcon(lucide.Monitor, 'Monitor');
/** the computer a bot starts on */
export const Computer = createIcon(lucide.Computer, 'Computer');
export const Maximize2 = createIcon(lucide.Maximize2, 'Maximize2');
export const MonitorUp = createIcon(lucide.MonitorUp, 'MonitorUp');
export const MonitorSmartphone = createIcon(lucide.MonitorSmartphone, 'MonitorSmartphone');
export const Smartphone = createIcon(lucide.Smartphone, 'Smartphone');
/** AppuBot Cloud: the managed computer (features/cloud) */
export const Cloud = createIcon(lucide.Cloud, 'Cloud');
/** A person's own server running AppuBot (features/cloud) */
export const Server = createIcon(lucide.Server, 'Server');
export const Minus = createIcon(lucide.Minus, 'Minus');
export const Users = createIcon(lucide.Users, 'Users');
/** a chief bot */
export const User = createIcon(lucide.User, 'User');
export const UserPlus = createIcon(lucide.UserPlus, 'UserPlus');
export const ScrollText = createIcon(lucide.ScrollText, 'ScrollText');

/* ---------- appearance ---------- */
export const Sun = createIcon(lucide.Sun, 'Sun');
export const House = createIcon(lucide.House, 'House');
export const Moon = createIcon(lucide.Moon, 'Moon');
/** a plan card's lines: a computer that sleeps, no limit, a price for each person, storage */
export const MoonStar = createIcon(lucide.MoonStar, 'MoonStar');
export const InfinityIcon = createIcon(lucide.Infinity, 'InfinityIcon');
export const Tag = createIcon(lucide.Tag, 'Tag');
export const Database = createIcon(lucide.Database, 'Database');

/** Lucide's check from its short end, for the ticks that draw themselves */
export const CHECK_PATH = 'M4 12l5 5L20 6';
