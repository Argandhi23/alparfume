"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";

type Theme = "light" | "dark";

interface ThemeContextType {
  theme: Theme;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<Theme>("light");
  const themeRef = useRef<Theme>("light");

  useEffect(() => {
    try {
      const savedTheme = localStorage.getItem("theme");
      if (savedTheme === "dark" || savedTheme === "light") {
        themeRef.current = savedTheme;
        setTheme(savedTheme);
        document.documentElement.setAttribute("data-theme", savedTheme);
      } else {
        themeRef.current = "light";
        document.documentElement.setAttribute("data-theme", "light");
      }
    } catch {
      themeRef.current = "light";
      document.documentElement.setAttribute("data-theme", "light");
    }
  }, []);

  const toggleTheme = useCallback(() => {
    const nextTheme: Theme = themeRef.current === "light" ? "dark" : "light";
    themeRef.current = nextTheme;

    const applyThemeDom = () => {
      try {
        localStorage.setItem("theme", nextTheme);
      } catch {
        // Ignore private browsing errors
      }
      document.documentElement.setAttribute("data-theme", nextTheme);
    };

    if (typeof document !== "undefined" && typeof document.startViewTransition === "function") {
      try {
        const transition = document.startViewTransition(() => {
          applyThemeDom();
          flushSync(() => {
            setTheme(nextTheme);
          });
        });
        transition.finished.catch(() => {
          // Ignore aborted view transitions on rapid double-toggles
        });
        return;
      } catch {
        // Fallback below if startViewTransition throws
      }
    }

    applyThemeDom();
    setTheme(nextTheme);
  }, []);

  const value = useMemo<ThemeContextType>(
    () => ({ theme, toggleTheme }),
    [theme, toggleTheme]
  );

  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
}
