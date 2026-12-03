"use client";

import { create } from "zustand";
import type { ViewType } from "@facelab/domain/landmarks/types";

export type ToastTone = "info" | "success" | "warn" | "error";

export interface Toast {
  id: string;
  title: string;
  description?: string;
  tone: ToastTone;
  /** Milliseconds; 0 keeps the toast until dismissed. */
  duration: number;
}

interface UIState {
  toasts: Toast[];
  paletteOpen: boolean;
  navOpen: boolean;
  metricDetailId: string | null;
  detailView: ViewType | null;
  pushToast: (toast: Omit<Toast, "id" | "tone" | "duration"> & { tone?: ToastTone; duration?: number }) => string;
  dismissToast: (id: string) => void;
  setPaletteOpen: (open: boolean) => void;
  setNavOpen: (open: boolean) => void;
  openMetricDetail: (metricId: string, view?: ViewType | null) => void;
  closeMetricDetail: () => void;
}

export const useUIStore = create<UIState>((set) => ({
  toasts: [],
  paletteOpen: false,
  navOpen: false,
  metricDetailId: null,
  detailView: null,
  pushToast: ({ title, description, tone = "info", duration = 5000 }) => {
    const id = `toast-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    set((state) => ({ toasts: [...state.toasts, { id, title, description, tone, duration }] }));
    if (duration > 0) {
      setTimeout(() => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })), duration);
    }
    return id;
  },
  dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),
  setPaletteOpen: (open) => set({ paletteOpen: open }),
  setNavOpen: (open) => set({ navOpen: open }),
  openMetricDetail: (metricId, view = null) => set({ metricDetailId: metricId, detailView: view }),
  closeMetricDetail: () => set({ metricDetailId: null, detailView: null }),
}));

export const toast = {
  info: (title: string, description?: string) => useUIStore.getState().pushToast({ title, description, tone: "info" }),
  success: (title: string, description?: string) =>
    useUIStore.getState().pushToast({ title, description, tone: "success" }),
  warn: (title: string, description?: string) =>
    useUIStore.getState().pushToast({ title, description, tone: "warn", duration: 7000 }),
  error: (title: string, description?: string) =>
    useUIStore.getState().pushToast({ title, description, tone: "error", duration: 9000 }),
};
