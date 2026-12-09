import { createContext, useContext } from 'react';

export const AdminRouteContext = createContext<string | null>('/xun');
export const useAdminRoute = () => useContext(AdminRouteContext);
