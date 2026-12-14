import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { ToastProvider } from './components/ui'
import CustomerHome from './pages/customer/CustomerHome'
import TicketPage from './pages/customer/TicketPage'
import LookupPage from './pages/customer/LookupPage'
import AdminApp from './pages/admin/AdminApp'

export default function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Navigate to="/customer" replace />} />
          <Route path="/customer" element={<CustomerHome />} />
          <Route path="/customer/lookup" element={<LookupPage />} />
          <Route path="/customer/ticket/:no" element={<TicketPage />} />
          <Route path="/admin/*" element={<AdminApp />} />
          <Route path="*" element={<Navigate to="/customer" replace />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  )
}
