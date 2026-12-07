"use client";

import {
  createContext,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import type { StepDemo } from "./first-minutes.shared";

/** The portfolio layouts the demos offer (the real MASONRY, UNIFORM and COLUMN_BASE). */
export type DemoLayout = "masonry" | "uniform" | "columns";

/** Step 3 arranges it, step 4 shows it published. */
type PortfolioState = {
  /** Photo ids in the order the visitor arranged them. */
  order: string[];
  setOrder: Dispatch<SetStateAction<string[]>>;
  layout: DemoLayout;
  setLayout: Dispatch<SetStateAction<DemoLayout>>;
};

/**
 * Everything the section's steps share, one part per concern, so a step can read what an earlier
 * step produced. Add a part here (with its own state below) when another step needs to share data.
 */
/** Lets any step send the visitor to another step (the timeline owns which step is shown). */
type NavigationState = {
  /** Shows the step with this demo and brings the timeline into view. */
  goToDemo: (demo: StepDemo) => void;
  /** Called by the timeline, which knows the steps and how to move between them. */
  register: (goToDemo: (demo: StepDemo) => void) => void;
};

type FirstMinutesState = {
  portfolio: PortfolioState;
  navigation: NavigationState;
};

const FirstMinutesContext = createContext<FirstMinutesState | null>(null);

/**
 * Wraps the whole "Your first 15 minutes" section: the steps' shared state lives only in the page,
 * nothing is saved.
 */
export function FirstMinutesProvider({
  initialPortfolioOrder,
  children,
}: {
  initialPortfolioOrder: string[];
  children: ReactNode;
}) {
  const [order, setOrder] = useState(initialPortfolioOrder);
  const [layout, setLayout] = useState<DemoLayout>("masonry");
  const goToDemoRef = useRef<((demo: StepDemo) => void) | null>(null);

  // Stable: a ref, so registering and navigating never re-render the steps.
  const navigation = useMemo<NavigationState>(
    () => ({
      goToDemo: (demo) => goToDemoRef.current?.(demo),
      register: (goToDemo) => {
        goToDemoRef.current = goToDemo;
      },
    }),
    [],
  );

  const value = useMemo<FirstMinutesState>(
    () => ({ portfolio: { order, setOrder, layout, setLayout }, navigation }),
    [order, layout, navigation],
  );

  return (
    <FirstMinutesContext.Provider value={value}>
      {children}
    </FirstMinutesContext.Provider>
  );
}

export function useFirstMinutes(): FirstMinutesState {
  const state = useContext(FirstMinutesContext);
  if (!state) {
    throw new Error("useFirstMinutes must be used inside FirstMinutesProvider");
  }
  return state;
}
