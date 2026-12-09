import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { PermissionName } from '../lib/types';
import { isProfileCompleted } from '../utils/userValidation';

interface ProtectedRouteProps {
  children: React.ReactNode;
  requiredPermissions?: PermissionName[];
  requireAll?: boolean;
}

export default function ProtectedRoute({
  children,
  requiredPermissions,
  requireAll = false
}: ProtectedRouteProps) {
  const { user, profile, loading, hasPermission, hasAnyPermission, hasAllPermissions } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto"></div>
          <p className="mt-4 text-gray-600">Loading...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    // Remember where they were going (e.g. a link from an email) so sign-in returns them there.
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }

  if (profile?.require_password_change && location.pathname !== '/change-password') {
    return <Navigate to="/change-password" replace />;
  }

  const profileComplete = isProfileCompleted(profile);

  if (!profileComplete && location.pathname !== '/complete-profile' && location.pathname !== '/change-password') {
    return <Navigate to="/complete-profile" replace />;
  }

  if (profileComplete && location.pathname === '/complete-profile') {
    return <Navigate to="/dashboard" replace />;
  }

  if (requiredPermissions && requiredPermissions.length > 0) {
    const isAdmin = profile?.user_role === 'admin' || profile?.user_role === 'super_admin';
    const hasAccess = isAdmin || (requireAll
      ? hasAllPermissions(requiredPermissions)
      : hasAnyPermission(requiredPermissions));

    if (!hasAccess) {
      return <Navigate to="/dashboard" replace />;
    }
  }

  return <>{children}</>;
}
