import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "maplibre-gl/dist/maplibre-gl.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "MoveKochi — Journey Planner",
  description: "Compare Kochi Metro, Water Metro, Rapido and Uber in one journey planner.",
  applicationName: "MoveKochi",
  appleWebApp: {capable: true, title: "MoveKochi"},
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
