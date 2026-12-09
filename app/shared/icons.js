// Icons for all three apps: a curated Lucide subset (ISC licence), rendered as inline SVG strings.
// Only the icons imported here end up in the bundle.
import {
  House, LayoutGrid, ShoppingBag, ShoppingCart, ShoppingBasket, ReceiptText, User, CircleUser, Search, MapPin, Clock, Zap,
  ChevronRight, ChevronLeft, ChevronDown, ChevronUp, X, Plus, Minus, Heart, Bell, BellRing, Star, Phone, MessageCircle,
  Package, PackageCheck, PackageOpen, Truck, Bike, CircleCheck, CircleCheckBig, Check, CircleX, Tag, Percent, TicketPercent,
  Gift, Leaf, Milk, Wheat, Flame, Timer, Navigation as NavigationIcon, Map as MapIcon, Wallet, Banknote, QrCode, LogOut, Languages, Moon, Sun, RefreshCw,
  WifiOff, TriangleAlert, Info, Funnel, ArrowUpDown, SlidersHorizontal, Trash2, Pencil, Upload, Download, Users, ChartColumn,
  TrendingUp, Settings, Image as ImageIcon, Store, HandCoins, History, Repeat, Lock as LockIcon, ShieldCheck, ExternalLink, Sparkles, Volume2,
  ClipboardList, ListChecks, Megaphone, Carrot, Apple, Egg, Cookie, Droplet, Coffee, CupSoda, Baby, SprayCan, Croissant,
  IndianRupee, CalendarClock, Inbox, Menu, LayoutDashboard, FileText, ScrollText, Boxes, BadgePercent, Hourglass, Gauge
} from 'lucide';

const SET = {
  home: House, grid: LayoutGrid, bag: ShoppingBag, cart: ShoppingCart, basket: ShoppingBasket, receipt: ReceiptText,
  user: User, account: CircleUser, search: Search, pin: MapPin, clock: Clock, zap: Zap,
  right: ChevronRight, left: ChevronLeft, down: ChevronDown, up: ChevronUp, x: X, plus: Plus, minus: Minus,
  heart: Heart, bell: Bell, bellRing: BellRing, star: Star, phone: Phone, chat: MessageCircle,
  package: Package, packageCheck: PackageCheck, packageOpen: PackageOpen, truck: Truck, bike: Bike,
  ok: CircleCheck, okBig: CircleCheckBig, check: Check, fail: CircleX, tag: Tag, percent: Percent, coupon: TicketPercent,
  gift: Gift, leaf: Leaf, milk: Milk, wheat: Wheat, flame: Flame, timer: Timer, nav: NavigationIcon, map: MapIcon,
  wallet: Wallet, cash: Banknote, qr: QrCode, logout: LogOut, lang: Languages, moon: Moon, sun: Sun, retry: RefreshCw,
  offline: WifiOff, warn: TriangleAlert, info: Info, filter: Funnel, sort: ArrowUpDown, sliders: SlidersHorizontal,
  trash: Trash2, edit: Pencil, upload: Upload, download: Download, users: Users, chart: ChartColumn, trend: TrendingUp,
  settings: Settings, image: ImageIcon, store: Store, coins: HandCoins, history: History, repeat: Repeat, lock: LockIcon,
  shield: ShieldCheck, external: ExternalLink, sparkles: Sparkles, sound: Volume2, clipboard: ClipboardList,
  checklist: ListChecks, megaphone: Megaphone, carrot: Carrot, apple: Apple, egg: Egg, cookie: Cookie, droplet: Droplet,
  coffee: Coffee, soda: CupSoda, baby: Baby, spray: SprayCan, bread: Croissant, rupee: IndianRupee, schedule: CalendarClock,
  inbox: Inbox, menu: Menu, dashboard: LayoutDashboard, file: FileText, scroll: ScrollText, boxes: Boxes,
  badgePercent: BadgePercent, hourglass: Hourglass, gauge: Gauge
};

const attr = (o) => Object.entries(o).map(([k, v]) => `${k}="${String(v).replace(/"/g, '&quot;')}"`).join(' ');
const cache = new Map();

/**
 * Returns an inline SVG for a named icon. Decorative by default (aria-hidden);
 * pass `label` to make it an image with an accessible name.
 */
export function icon(name, { size = 20, stroke = 2, cls = '', label = '' } = {}) {
  const key = `${name}|${size}|${stroke}|${cls}|${label}`;
  if (cache.has(key)) return cache.get(key);
  const node = SET[name];
  if (!node) return '';
  const inner = node.map(([tag, a]) => `<${tag} ${attr(a)}/>`).join('');
  const a11y = label ? `role="img" aria-label="${label.replace(/"/g, '&quot;')}"` : 'aria-hidden="true" focusable="false"';
  const svg = `<svg class="ic ${cls}" xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" ${a11y}>${inner}</svg>`;
  cache.set(key, svg);
  return svg;
}

export const ICON_NAMES = Object.keys(SET);
