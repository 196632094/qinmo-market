import React from 'react';
import { AdminProvider } from './admin/context/AdminContext';
import AdminLayout from './admin/AdminLayout';

const Admin: React.FC = () => {
  return (
    <AdminProvider>
      <AdminLayout />
    </AdminProvider>
  );
};

export default Admin;
