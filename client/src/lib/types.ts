export type TicketStatus = 'WAITING' | 'CALLED' | 'COMPLETED' | 'CANCELLED'
export type Channel = 'MOBILE' | 'ONSITE'

export interface Bread {
  id: number
  name: string
  description: string
  price: number
  imageUrl: string
  maxPerOrder: number
  produced: number
  reserved: number
  remaining: number
  rounds: number
  soldOut: boolean
}

export interface QueueSummary {
  waiting: number
  called: number
  completed: number
  total: number
  currentCalledNo: number | null
  lastTicketNo: number
}

export interface BusinessDay {
  id: number
  bizDate: string
  status: 'OPEN' | 'CLOSED'
  openedAt?: string
  closedAt?: string | null
}

export interface StoreSnapshot {
  mobileEnabled: boolean
  stockPolicy: {
    produced: number
    remaining: number
    mobileQuota: number
    depletionRate: number | null
    reason: 'NO_PRODUCTION' | 'LIMIT_REACHED' | 'NO_WHOLE_UNIT' | null
  }
  store: { id: number; code: string; name: string; address: string }
  day: BusinessDay | null
  breads: Bread[]
  queue: QueueSummary
}

export interface LineItem { breadId: number; name: string; quantity: number; unitPrice: number }

export interface Ticket {
  id: number
  ticketNo: number
  channel: Channel
  customerName: string
  phoneLast4: string
  partySize: number
  status: TicketStatus
  totalAmount: number
  paymentStatus: 'PAY_ON_SITE' | 'PAID' | 'CANCELLED'
  createdAt: string
  calledAt: string | null
  completedAt: string | null
  items: LineItem[]
}

export interface ReservationResult {
  cancelCode?: string
  id: number
  ticketNo: number
  channel: Channel
  status: TicketStatus
  bizDate: string
  items: LineItem[]
  totalAmount: number
  waitingAhead: number
}

export interface TicketStatusView {
  ticketNo: number
  bizDate: string
  dayStatus: 'OPEN' | 'CLOSED'
  status: TicketStatus
  channel: Channel
  customerName: string
  waitingAhead: number
  totalAmount: number
  paymentStatus: 'PAY_ON_SITE' | 'PAID' | 'CANCELLED'
  items: LineItem[]
  createdAt: string
  calledAt: string | null
  completedAt: string | null
  queue: QueueSummary
}

export interface Dashboard extends StoreSnapshot { tickets: Ticket[] }

export interface Production { id: number; breadId: number; breadName: string; roundNo: number; quantity: number; createdBy: string; createdAt: string }

export interface DayListItem { id: number; bizDate: string; status: 'OPEN' | 'CLOSED'; lastTicketNo: number; ticketCount: number; openedAt: string; closedAt: string | null }

export interface DailyReport {
  day: BusinessDay
  breads: { breadId: number; name: string; price: number; produced: number; reserved: number; remaining: number; pickedUp: number; rounds: number }[]
  tickets: Ticket[]
  productions: Production[]
  totals: { produced: number; reserved: number; remaining: number; tickets: number; mobile: number; onsite: number; completed: number; notPickedUp: number; cancelled: number; expectedSales: number; paidSales: number }
}
