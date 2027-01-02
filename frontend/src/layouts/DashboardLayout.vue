<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted, type Directive } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useAuthStore } from '../stores/auth.store';
import { useCompanyStore } from '../stores/company.store';
import { formatRole } from '../utils/formatters';
import AppBadge from '../components/common/AppBadge.vue';

const SIDEBAR_STORAGE_KEY = 'app_sidebar_collapsed';

function readInitialCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

const router = useRouter();
const route = useRoute();
const authStore = useAuthStore();
const companyStore = useCompanyStore();

const isSidebarCollapsed = ref<boolean>(readInitialCollapsed());
const sidebarRef = ref<HTMLElement | null>(null);

interface RailTooltipState {
  visible: boolean;
  label: string;
  top: number;
  left: number;
}

const tooltip = ref<RailTooltipState>({
  visible: false,
  label: '',
  top: 0,
  left: 0,
});

let activeTooltipTarget: HTMLElement | null = null;

function showTooltip(el: HTMLElement, label: string) {
  if (!isSidebarCollapsed.value) return;
  const rect = el.getBoundingClientRect();
  const sidebarRect = sidebarRef.value?.getBoundingClientRect();
  activeTooltipTarget = el;
  tooltip.value = {
    visible: true,
    label,
    top: rect.top + rect.height / 2,
    left: (sidebarRect ? sidebarRect.right : rect.right + 12) + 10,
  };
}

function hideTooltip(el?: HTMLElement) {
  if (el && activeTooltipTarget && activeTooltipTarget !== el) return;
  activeTooltipTarget = null;
  tooltip.value.visible = false;
}

interface TooltipHostElement extends HTMLElement {
  __railTooltipCleanup?: () => void;
}

const vRailTooltip: Directive<TooltipHostElement, string> = {
  mounted(el, binding) {
    el.setAttribute('aria-label', binding.value);
    if (isSidebarCollapsed.value) {
      el.setAttribute('title', binding.value);
    }
    const onEnter = () => showTooltip(el, binding.value);
    const onLeave = () => hideTooltip(el);
    el.addEventListener('mouseenter', onEnter);
    el.addEventListener('mouseleave', onLeave);
    el.addEventListener('focus', onEnter);
    el.addEventListener('blur', onLeave);
    el.__railTooltipCleanup = () => {
      el.removeEventListener('mouseenter', onEnter);
      el.removeEventListener('mouseleave', onLeave);
      el.removeEventListener('focus', onEnter);
      el.removeEventListener('blur', onLeave);
    };
  },
  updated(el, binding) {
    el.setAttribute('aria-label', binding.value);
    if (isSidebarCollapsed.value) {
      el.setAttribute('title', binding.value);
    } else {
      el.removeAttribute('title');
    }
  },
  unmounted(el) {
    el.__railTooltipCleanup?.();
    delete el.__railTooltipCleanup;
    hideTooltip(el);
  },
};

function toggleSidebar() {
  isSidebarCollapsed.value = !isSidebarCollapsed.value;
  hideTooltip();
  try {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, String(isSidebarCollapsed.value));
  } catch {
    // Ignore storage errors (e.g. private browsing restrictions)
  }
}

watch(
  () => route.fullPath,
  () => hideTooltip()
);

function handleWindowResize() {
  hideTooltip();
}

onMounted(async () => {
  window.addEventListener('resize', handleWindowResize);
  if (!companyStore.loadedFull) {
    await companyStore.fetchCompanyProfile();
  }
});

onUnmounted(() => {
  window.removeEventListener('resize', handleWindowResize);
});

function handleLogout() {
  authStore.logout();
  router.push('/login');
}
</script>

<template>
  <div class="app-layout">
    <!-- Top Header -->
    <header class="top-header">
      <div class="header-left">
        <button
          class="menu-toggle"
          type="button"
          :aria-expanded="!isSidebarCollapsed"
          :aria-label="isSidebarCollapsed ? 'Développer le menu latéral' : 'Réduire le menu latéral'"
          :title="isSidebarCollapsed ? 'Développer le menu' : 'Réduire le menu'"
          @click="toggleSidebar"
        >
          <svg
            v-if="isSidebarCollapsed"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <rect width="18" height="18" x="3" y="3" rx="2" />
            <path d="M9 3v18" />
            <path d="m14 9 3 3-3 3" />
          </svg>
          <svg
            v-else
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <rect width="18" height="18" x="3" y="3" rx="2" />
            <path d="M9 3v18" />
            <path d="m16 15-3-3 3-3" />
          </svg>
        </button>
        <div class="brand">
          <img
            v-if="companyStore.profile.logoDataUrl"
            class="brand-mark"
            :src="companyStore.profile.logoDataUrl"
            :alt="companyStore.shortName"
          />
          <span v-else class="brand-initials-badge">{{ companyStore.initials }}</span>
          <span class="brand-title">{{ companyStore.shortName }}</span>
        </div>
      </div>

      <div class="header-right">
        <!-- User Profile Pill -->
        <div class="user-pill">
          <div class="user-avatar">
            {{ authStore.user?.fullName ? authStore.user.fullName.charAt(0) : 'U' }}
          </div>
          <div class="user-info">
            <span class="user-name">{{ authStore.user?.fullName }}</span>
            <AppBadge size="sm" :variant="authStore.isAdmin ? 'neutral' : 'info'">
              {{ formatRole(authStore.role) }}
            </AppBadge>
          </div>
          <button class="logout-btn" title="Déconnexion" @click="handleLogout">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <polyline points="16 17 21 12 16 7" />
              <line x1="21" y1="12" x2="9" y2="12" />
            </svg>
          </button>
        </div>
      </div>
    </header>

    <div class="app-body">
      <!-- Left Sidebar Navigation -->
      <aside
        ref="sidebarRef"
        :class="['sidebar', { 'is-collapsed': isSidebarCollapsed }]"
        @scroll="hideTooltip()"
      >
        <nav class="nav-list" aria-label="Navigation principale">
          <div class="nav-section-header is-first">
            <span class="nav-section-label">OPÉRATIONS PRINCIPALES</span>
          </div>

          <router-link
            v-rail-tooltip="'Tableau de bord'"
            to="/dashboard"
            class="nav-item"
            active-class="active"
          >
            <svg class="nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect width="7" height="9" x="3" y="3" rx="1" />
              <rect width="7" height="5" x="14" y="3" rx="1" />
              <rect width="7" height="9" x="14" y="12" rx="1" />
              <rect width="7" height="5" x="3" y="16" rx="1" />
            </svg>
            <span class="nav-label">Tableau de bord</span>
          </router-link>

          <router-link
            v-rail-tooltip="'Stock & Inventaire'"
            to="/inventory"
            class="nav-item"
            active-class="active"
          >
            <svg class="nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
              <path d="m3.3 7 8.7 5 8.7-5" />
              <path d="M12 22V12" />
            </svg>
            <span class="nav-label">Stock & Inventaire</span>
          </router-link>

          <router-link
            v-rail-tooltip="'Mouvements de Stock'"
            to="/movements"
            class="nav-item"
            active-class="active"
          >
            <svg class="nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="17 1 21 5 17 9" />
              <path d="M3 11V9a4 4 0 0 1 4-4h14" />
              <polyline points="7 23 3 19 7 15" />
              <path d="M21 13v2a4 4 0 0 1-4 4H3" />
            </svg>
            <span class="nav-label">Mouvements de Stock</span>
          </router-link>

          <router-link
            v-rail-tooltip="'Ventes & Factures'"
            to="/sales"
            class="nav-item"
            active-class="active"
          >
            <svg class="nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="8" cy="21" r="1" />
              <circle cx="19" cy="21" r="1" />
              <path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12" />
            </svg>
            <span class="nav-label">Ventes & Factures</span>
          </router-link>

          <router-link
            v-rail-tooltip="'Clients & Comptes'"
            to="/clients"
            class="nav-item"
            active-class="active"
          >
            <svg class="nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
            <span class="nav-label">Clients & Comptes</span>
          </router-link>

          <router-link
            v-rail-tooltip="'Achats & Réceptions'"
            to="/purchases"
            class="nav-item"
            active-class="active"
          >
            <svg class="nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" />
              <path d="M3 6h18" />
              <path d="M16 10a4 4 0 0 1-8 0" />
            </svg>
            <span class="nav-label">Achats & Réceptions</span>
          </router-link>

          <router-link
            v-rail-tooltip="'Fournisseurs'"
            to="/suppliers"
            class="nav-item"
            active-class="active"
          >
            <svg class="nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="1" y="3" width="15" height="13" rx="1" />
              <polygon points="16 8 20 8 23 11 23 16 16 16 16 8" />
              <circle cx="5.5" cy="18.5" r="2.5" />
              <circle cx="18.5" cy="18.5" r="2.5" />
            </svg>
            <span class="nav-label">Fournisseurs</span>
          </router-link>

          <div class="nav-section-header">
            <span class="nav-section-label">GESTION & RH</span>
            <span class="nav-section-divider" aria-hidden="true"></span>
          </div>

          <router-link
            v-rail-tooltip="'Catalogue Produits'"
            to="/products"
            class="nav-item"
            active-class="active"
          >
            <svg class="nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect width="20" height="14" x="2" y="7" rx="2" ry="2" />
              <path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" />
            </svg>
            <span class="nav-label">Catalogue Produits</span>
          </router-link>

          <router-link
            v-rail-tooltip="'Dépenses d\'Exploitation'"
            to="/expenses"
            class="nav-item"
            active-class="active"
          >
            <svg class="nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="12" y1="1" x2="12" y2="23" />
              <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
            </svg>
            <span class="nav-label">Dépenses d'Exploitation</span>
          </router-link>

          <router-link
            v-rail-tooltip="'Personnel (RH)'"
            to="/employees"
            class="nav-item"
            active-class="active"
          >
            <svg class="nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
            <span class="nav-label">Personnel (RH)</span>
          </router-link>

          <router-link
            v-rail-tooltip="'Paiement des Salaires'"
            to="/salaries"
            class="nav-item"
            active-class="active"
          >
            <svg class="nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect width="20" height="14" x="2" y="5" rx="2" />
              <line x1="2" y1="10" x2="22" y2="10" />
            </svg>
            <span class="nav-label">Paiement des Salaires</span>
          </router-link>

          <div class="nav-section-header">
            <span class="nav-section-label">RAPPORTS & ANALYSE</span>
            <span class="nav-section-divider" aria-hidden="true"></span>
          </div>

          <router-link
            v-rail-tooltip="'Valorisation du Stock'"
            to="/reports/valuation"
            class="nav-item"
            active-class="active"
          >
            <svg class="nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M3 3v18h18" />
              <path d="m19 9-5 5-4-4-3 3" />
            </svg>
            <span class="nav-label">Valorisation du Stock</span>
          </router-link>

          <router-link
            v-rail-tooltip="'États Financiers'"
            to="/reports/financial"
            class="nav-item"
            active-class="active"
          >
            <svg class="nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M21.21 15.89A10 10 0 1 1 8 2.83" />
              <path d="M22 12A10 10 0 0 0 12 2v10z" />
            </svg>
            <span class="nav-label">États Financiers</span>
          </router-link>

          <template v-if="authStore.isAdmin">
            <div class="nav-section-header">
              <span class="nav-section-label">ADMINISTRATION</span>
              <span class="nav-section-divider" aria-hidden="true"></span>
            </div>

            <router-link
              v-rail-tooltip="'Journaux d\'Audit'"
              to="/admin/audit-logs"
              class="nav-item"
              active-class="active"
            >
              <svg class="nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="16" y1="13" x2="8" y2="13" />
                <line x1="16" y1="17" x2="8" y2="17" />
                <polyline points="10 9 9 9 8 9" />
              </svg>
              <span class="nav-label">Journaux d'Audit</span>
            </router-link>

            <router-link
              v-rail-tooltip="'Comptes Utilisateurs'"
              to="/admin/users"
              class="nav-item"
              active-class="active"
            >
              <svg class="nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
              <span class="nav-label">Comptes Utilisateurs</span>
            </router-link>

            <router-link
              v-rail-tooltip="'Entreprise'"
              to="/admin/company"
              class="nav-item"
              active-class="active"
            >
              <svg class="nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z" />
                <path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" />
                <path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2" />
                <path d="M10 6h4" />
                <path d="M10 10h4" />
                <path d="M10 14h4" />
                <path d="M10 18h4" />
              </svg>
              <span class="nav-label">Entreprise</span>
            </router-link>
          </template>
        </nav>
      </aside>

      <!-- Floating Tooltip for Collapsed Rail -->
      <Teleport to="body">
        <Transition name="rail-tooltip">
          <div
            v-if="tooltip.visible && isSidebarCollapsed"
            class="sidebar-rail-tooltip no-print"
            role="tooltip"
            :style="{ top: `${tooltip.top}px`, left: `${tooltip.left}px` }"
          >
            {{ tooltip.label }}
          </div>
        </Transition>
      </Teleport>

      <!-- Main Content Stage -->
      <main class="main-content">
        <div class="content-container">
          <router-view />
        </div>
      </main>
    </div>
  </div>
</template>

<style scoped>
.app-layout {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  background-color: #fafafa;
}

.top-header {
  height: 60px;
  background-color: var(--color-bg);
  border-bottom: 1px solid var(--color-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 20px;
  position: sticky;
  top: 0;
  z-index: 100;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 14px;
}

.menu-toggle {
  background: none;
  border: none;
  cursor: pointer;
  color: var(--color-text-primary);
  width: 34px;
  height: 34px;
  border-radius: var(--radius-sm);
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background-color var(--transition-fast), color var(--transition-fast);
}

.menu-toggle:hover {
  background-color: var(--color-surface);
}

.brand {
  display: flex;
  align-items: center;
  gap: 8px;
}

.brand-mark {
  width: 24px;
  height: 24px;
  border-radius: 4px;
  object-fit: contain;
}

.brand-initials-badge {
  width: 24px;
  height: 24px;
  border-radius: 4px;
  background-color: var(--color-primary);
  color: #ffffff;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.brand-title {
  font-size: 15px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--color-primary);
}

.header-right {
  display: flex;
  align-items: center;
  gap: 16px;
}

.user-pill {
  display: flex;
  align-items: center;
  gap: 10px;
}

.user-avatar {
  width: 28px;
  height: 28px;
  background-color: var(--color-primary);
  color: var(--color-text-inverse);
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 600;
}

.user-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.user-name {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-primary);
}

.logout-btn {
  background: none;
  border: none;
  color: var(--color-text-secondary);
  cursor: pointer;
  padding: 6px;
  border-radius: var(--radius-sm);
  display: flex;
  align-items: center;
  margin-left: 4px;
}

.logout-btn:hover {
  background-color: var(--color-danger-bg);
  color: var(--color-danger);
}

.app-body {
  display: flex;
  flex: 1;
}

.sidebar {
  width: 240px;
  flex-shrink: 0;
  background-color: var(--color-bg);
  border-right: 1px solid var(--color-border);
  padding: 12px;
  transition: width 220ms cubic-bezier(0.4, 0, 0.2, 1);
  overflow-y: auto;
  overflow-x: hidden;
  position: sticky;
  top: 60px;
  height: calc(100vh - 60px);
  align-self: flex-start;
}

.sidebar.is-collapsed {
  width: 65px;
  scrollbar-width: none;
}

.sidebar.is-collapsed::-webkit-scrollbar {
  width: 0;
  height: 0;
}

.nav-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.nav-section-header {
  display: flex;
  align-items: flex-end;
  height: 26px;
  margin-top: 10px;
  padding: 0 11px 4px;
  overflow: hidden;
  transition:
    height 200ms cubic-bezier(0.4, 0, 0.2, 1),
    margin 200ms cubic-bezier(0.4, 0, 0.2, 1),
    padding 200ms cubic-bezier(0.4, 0, 0.2, 1);
}

.nav-section-header.is-first {
  height: 22px;
  margin-top: 0;
}

.nav-section-label {
  font-size: 10px;
  font-weight: 700;
  color: var(--color-text-secondary);
  letter-spacing: 0.08em;
  white-space: nowrap;
  opacity: 1;
  transition: opacity 140ms ease;
}

.nav-section-divider {
  display: none;
  width: 24px;
  height: 1px;
  background-color: var(--color-border-dark);
  opacity: 0.65;
  border-radius: 1px;
}

.sidebar.is-collapsed .nav-section-header.is-first {
  height: 0;
  margin-top: 0;
  padding: 0;
}

.sidebar.is-collapsed .nav-section-header:not(.is-first) {
  height: 17px;
  margin: 2px 0;
  padding: 0;
  align-items: center;
  justify-content: center;
}

.sidebar.is-collapsed .nav-section-label {
  display: none;
  opacity: 0;
}

.sidebar.is-collapsed .nav-section-divider {
  display: block;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 11px;
  height: 38px;
  padding: 0 11px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  font-weight: 500;
  color: var(--color-text-primary);
  text-decoration: none;
  white-space: nowrap;
  overflow: hidden;
  transition:
    background-color var(--transition-fast),
    color var(--transition-fast),
    gap 200ms cubic-bezier(0.4, 0, 0.2, 1);
}

.nav-item:hover {
  background-color: var(--color-surface);
}

.nav-item.active {
  background-color: var(--color-primary);
  color: var(--color-text-inverse);
}

.nav-icon {
  flex-shrink: 0;
}

.nav-label {
  overflow: hidden;
  text-overflow: ellipsis;
  opacity: 1;
  transition: opacity 150ms ease;
}

.sidebar.is-collapsed .nav-item {
  gap: 0;
}

.sidebar.is-collapsed .nav-label {
  opacity: 0;
  width: 0;
  pointer-events: none;
}

.main-content {
  flex: 1;
  min-width: 0;
  padding: 28px 28px 40px;
}

.content-container {
  max-width: var(--container-max-width);
  margin: 0 auto;
}
</style>

<style>
.sidebar-rail-tooltip {
  position: fixed;
  z-index: 1000;
  transform: translateY(-50%);
  background-color: var(--color-primary);
  color: var(--color-text-inverse);
  font-family: var(--font-sans);
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.25;
  letter-spacing: -0.01em;
  padding: 6px 11px;
  border-radius: var(--radius-sm);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.16), 0 0 0 1px rgba(255, 255, 255, 0.08);
  white-space: nowrap;
  pointer-events: none;
}

.sidebar-rail-tooltip::before {
  content: '';
  position: absolute;
  left: -4px;
  top: 50%;
  width: 8px;
  height: 8px;
  background-color: var(--color-primary);
  transform: translateY(-50%) rotate(45deg);
  border-radius: 1.5px;
}

.rail-tooltip-enter-active,
.rail-tooltip-leave-active {
  transition: opacity 120ms cubic-bezier(0.4, 0, 0.2, 1), transform 120ms cubic-bezier(0.4, 0, 0.2, 1);
}

.rail-tooltip-enter-from,
.rail-tooltip-leave-to {
  opacity: 0;
  transform: translate(-4px, -50%);
}
</style>
