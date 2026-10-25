import { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { useAuth } from './auth.jsx';
import Layout from './components/Layout.jsx';
import { useI18n } from './i18n.jsx';
import Home from './pages/Home.jsx';
import Login from './pages/Login.jsx';
import Register from './pages/Register.jsx';

// Each role's dashboard is loaded only when that role logs in, keeping the first download small.
// Retrying dynamic import protects against stale cache, temporary network errors, and on-demand Vite dep re-bundling.
function safeLazy(loader) {
    return lazy(async () => {
        try {
            return await loader();
        } catch (err) {
            console.warn('Dynamic import failed, retrying once...', err);
            return await loader();
        }
    });
}

const DASHBOARDS = {
    donor: safeLazy(() => import('./pages/donor/DonorDashboard.jsx')),
    recipient: safeLazy(() => import('./pages/recipient/RecipientDashboard.jsx')),
    bloodbank: safeLazy(() => import('./pages/bank/BloodBankDashboard.jsx')),
    hospital: safeLazy(() => import('./pages/transplant/TransplantDashboard.jsx')),
    organ_bank: safeLazy(() => import('./pages/transplant/TransplantDashboard.jsx')),
    admin: safeLazy(() => import('./pages/manager/ManagerDashboard.jsx')),
};
const Profile = safeLazy(() => import('./pages/Profile.jsx'));
const Notifications = safeLazy(() => import('./pages/Notifications.jsx'));
const ForgotPassword = safeLazy(() => import('./pages/ForgotPassword.jsx'));
const ResetPassword = safeLazy(() => import('./pages/ResetPassword.jsx'));

// Pages after login share one layout (side menu, notifications), kept while moving between them.
function RequireAuth() {
    const { user, loading } = useAuth();
    const { t } = useI18n();
    if (loading) return <div className="page-loading">{t('Loading…')}</div>;
    if (!user) return <Navigate to="/login" replace />;
    return <Layout />;
}

function Dashboard() {
    const { user } = useAuth();
    const Component = DASHBOARDS[user.role];
    return <Component />;
}

export default function App() {
    const { user } = useAuth();
    return (
        <Routes>
            <Route path="/" element={user ? <Navigate to="/dashboard" replace /> : <Home />} />
            <Route path="/login" element={user ? <Navigate to="/dashboard" replace /> : <Login />} />
            <Route path="/register" element={user ? <Navigate to="/dashboard" replace /> : <Register />} />
            <Route path="/forgot-password" element={<Suspense fallback={null}><ForgotPassword /></Suspense>} />
            <Route path="/reset-password" element={<Suspense fallback={null}><ResetPassword /></Suspense>} />
            <Route element={<RequireAuth />}>
                <Route path="/dashboard/:section?" element={<Dashboard />} />
                <Route path="/profile" element={<Profile />} />
                <Route path="/notifications" element={<Notifications />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
    );
}
