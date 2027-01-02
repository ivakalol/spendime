import { Navigate, useLocation } from 'react-router-dom';
import { useMe } from '../api/queries';
import { ErrorState, LoadingState } from '../components/ui';

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const me = useMe();
  const location = useLocation();
  if (me.isPending) return <LoadingState />;
  if (me.data) return children;
  // Only a definite signed-out answer leads to login. An unreachable server is not one.
  if (me.isError) return <main className="mx-auto max-w-xl px-4 pt-24"><ErrorState error={me.error} retry={() => void me.refetch()} /></main>;
  return <Navigate to="/login" replace state={{ from: location.pathname + location.search + location.hash }} />;
}
