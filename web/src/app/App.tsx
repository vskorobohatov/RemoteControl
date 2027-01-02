import type { ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router";
import type { Permission } from "@server/types";
import { AuthGate } from "./layouts/AuthGate";
import { AppShell } from "./layouts/AppShell";
import { useRemoteControlContext } from "./providers/RemoteControlContext";
import { DashboardPage } from "@pages/DashboardPage";
import { MonitorPage } from "@pages/MonitorPage";
import { SettingsPage } from "@pages/SettingsPage";
import { UsersPage } from "@pages/UsersPage";
import { ServiceBuilderPage } from "@features/services/builder/ServiceBuilderPage";
import { ServiceDetailsPage } from "@features/services/details/ServiceDetailsPage";
import { UserEditorPage } from "@features/users/editor/UserEditorPage";

function RequirePermission({ permission, children }: { permission: Permission; children: ReactNode }) {
  const rc = useRemoteControlContext();
  /* Offline the client holds no permissions, so this gate cannot be trusted either way; the page it
     guards renders its own empty state instead of bouncing to a dashboard that knows nothing. */
  if (rc.stale) {
    return <>{children}</>;
  }
  return rc.can(permission) ? <>{children}</> : <Navigate to="/" replace />;
}

export function App() {
  const rc = useRemoteControlContext();

  if (rc.session === null) {
    return <AuthGate />;
  }

  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<DashboardPage />} />
        <Route
          path="services/new"
          element={
            <RequirePermission permission="services:control">
              <ServiceBuilderPage mode="create" />
            </RequirePermission>
          }
        />
        <Route
          path="services/:serviceId"
          element={
            <RequirePermission permission="services:view">
              <ServiceDetailsPage />
            </RequirePermission>
          }
        />
        <Route
          path="services/:serviceId/edit"
          element={
            <RequirePermission permission="services:control">
              <ServiceBuilderPage mode="edit" />
            </RequirePermission>
          }
        />
        <Route
          path="monitor"
          element={
            <RequirePermission permission="metrics:view">
              <MonitorPage />
            </RequirePermission>
          }
        />
        <Route
          path="settings"
          element={
            <RequirePermission permission="update:view">
              <SettingsPage />
            </RequirePermission>
          }
        />
        <Route
          path="users"
          element={
            <RequirePermission permission="users:manage">
              <UsersPage />
            </RequirePermission>
          }
        />
        <Route
          path="users/new"
          element={
            <RequirePermission permission="users:manage">
              <UserEditorPage mode="create" />
            </RequirePermission>
          }
        />
        <Route
          path="users/:userId/edit"
          element={
            <RequirePermission permission="users:manage">
              <UserEditorPage mode="edit" />
            </RequirePermission>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
