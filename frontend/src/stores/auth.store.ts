import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { User, RoleType, AuthResponse } from '../types';
import { authService } from '../services/auth.service';
import { useCompanyStore } from './company.store';
import { clearProductImageCache } from '../utils/productImageCache';

export const useAuthStore = defineStore('auth', () => {
  const token = ref<string | null>(localStorage.getItem('token'));
  const user = ref<User | null>(
    localStorage.getItem('user') ? JSON.parse(localStorage.getItem('user')!) : null
  );

  const isAuthenticated = computed(() => !!token.value && !!user.value);
  const role = computed<RoleType | null>(() => user.value?.role || null);
  const isAdmin = computed(() => role.value === 'ADMIN');
  const isManager = computed(() => role.value === 'MANAGER');
  const isAccountant = computed(() => role.value === 'ACCOUNTANT');

  async function login(credentials: { username: string; password: string }) {
    const res: AuthResponse = await authService.login(credentials);
    token.value = res.token;
    localStorage.setItem('token', res.token);

    const currentUser: User = {
      id: res.userId,
      username: res.username,
      fullName: res.fullName,
      role: res.role,
      active: true,
      createdAt: '',
      updatedAt: '',
    };
    user.value = currentUser;
    localStorage.setItem('user', JSON.stringify(currentUser));
    localStorage.removeItem('selectedWarehouseId');

    useCompanyStore().fetchCompanyProfile(true);
  }

  function logout() {
    token.value = null;
    user.value = null;
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    localStorage.removeItem('selectedWarehouseId');
    clearProductImageCache();
  }

  return {
    token,
    user,
    role,
    isAuthenticated,
    isAdmin,
    isManager,
    isAccountant,
    login,
    logout,
  };
});
