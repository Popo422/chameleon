import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import Home from './screens/Home';
import LocalGame from './screens/local/LocalGame';
import OnlineHome from './screens/online/OnlineHome';
import Room from './screens/online/Room';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/local" element={<LocalGame />} />
        <Route path="/online" element={<OnlineHome />} />
        <Route path="/room/:code" element={<Room />} />
        {/* Old links: /join/CODE and /room/CODE/lobby etc. */}
        <Route path="/join/:code" element={<LegacyRoomRedirect />} />
        <Route path="/room/:code/*" element={<LegacyRoomRedirect />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toaster
        position="top-center"
        toastOptions={{
          duration: 2500,
          className: 'toast',
        }}
      />
    </BrowserRouter>
  );
}

function LegacyRoomRedirect() {
  const code = window.location.pathname.split('/')[2] ?? '';
  return <Navigate to={`/room/${code}`} replace />;
}
