"use client";

import {
  createContext,
  type ReactElement,
  useContext,
  useEffect,
  useState,
} from "react";
import { readStorage, writeStorage } from "@/lib/utils/browser-storage";

const SHRINKED_STORAGE_KEY = "main-nav-shrinked";

type MainNavContextType = {
  shrinked: boolean;
  setShrinked: (value: boolean) => void;
  toggleShrinked: () => void;
  mobileOpen: boolean;
  setMobileOpen: (value: boolean) => void;
  toggleMobile: () => void;
};

const MainNavContext = createContext<MainNavContextType>({
  shrinked: false,
  setShrinked: () => {},
  toggleShrinked: () => {},
  mobileOpen: false,
  setMobileOpen: () => {},
  toggleMobile: () => {},
});

export const useMainNav = () => useContext(MainNavContext);

export const MainNavProvider = ({
  children,
  defaultShrinked = false,
}: {
  children: ReactElement;
  defaultShrinked?: boolean;
}) => {
  const [shrinked, setShrinkedState] = useState<boolean>(defaultShrinked);
  const [mobileOpen, setMobileOpen] = useState(false);

  // Restore the artist's last choice after mount: reading storage during render would
  // make the server and client HTML disagree.
  useEffect(() => {
    const stored = readStorage("local", SHRINKED_STORAGE_KEY);
    if (stored !== null) setShrinkedState(stored === "1");
  }, []);

  const setShrinked = (value: boolean) => {
    setShrinkedState(value);
    writeStorage("local", SHRINKED_STORAGE_KEY, value ? "1" : "0");
  };
  const toggleShrinked = () => setShrinked(!shrinked);
  const toggleMobile = () => setMobileOpen((prev) => !prev);

  return (
    <MainNavContext.Provider
      value={{
        shrinked,
        setShrinked,
        toggleShrinked,
        mobileOpen,
        setMobileOpen,
        toggleMobile,
      }}
    >
      {children}
    </MainNavContext.Provider>
  );
};
