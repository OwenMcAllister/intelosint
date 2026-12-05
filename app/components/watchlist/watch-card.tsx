"use client";
import { createContext, useContext, useState, type ReactNode } from "react";

const Editor = createContext<[boolean, (value: boolean) => void] | null>(null);
export const useCardEditor = () => useContext(Editor);

export function WatchCard({
  name,
  children,
}: {
  name: string;
  children: ReactNode;
}) {
  const editor = useState(false);
  return (
    <Editor.Provider value={editor}>
      <article
        aria-label={name}
        className="overflow-hidden rounded-md border bg-card"
      >
        {children}
      </article>
    </Editor.Provider>
  );
}
