import React from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { AuthProvider } from './contexts/AuthContext';
import { SeasonProvider } from './contexts/SeasonContext';
import ProtectedRoute from './components/ProtectedRoute';
import Layout from './components/Layout';
import Dashboard from './pages/Dashboard';
import TicketSales from './pages/TicketSales';
import DiaryManagement from './pages/DiaryManagement';
import Search from './pages/Search';
import Winners from './pages/Winners';
import PublicWinners from './pages/PublicWinners';

// The public winners screen can be pinned to a season with ?season=season1
const urlSeason = new URLSearchParams(window.location.search).get('season') ?? undefined;

function App() {
  return (
    <AuthProvider>
      <SeasonProvider initialSeasonId={urlSeason}>
        <Router>
          <Routes>
            <Route path="/public-winners" element={<PublicWinners />} />
            <Route
              path="/*"
              element={
                <ProtectedRoute>
                  <Layout>
                    <Routes>
                      <Route path="/" element={<Dashboard />} />
                      <Route path="/tickets" element={<TicketSales />} />
                      <Route path="/diaries" element={<DiaryManagement />} />
                      <Route path="/search" element={<Search />} />
                      <Route path="/winners" element={<Winners />} />
                    </Routes>
                  </Layout>
                </ProtectedRoute>
              }
            />
          </Routes>
          <Toaster
            position={window.matchMedia('(max-width: 639px)').matches ? 'top-center' : 'top-right'}
            containerStyle={{ top: 'calc(env(safe-area-inset-top) + 12px)' }}
            toastOptions={{
              duration: 3500,
              style: { background: '#161C3F', color: '#fff', borderRadius: '10px', fontSize: '14px' },
              success: { iconTheme: { primary: '#3FA875', secondary: '#fff' } },
              error: { duration: 6000, iconTheme: { primary: '#DE5656', secondary: '#fff' } },
            }}
          />
        </Router>
      </SeasonProvider>
    </AuthProvider>
  );
}

export default App;
