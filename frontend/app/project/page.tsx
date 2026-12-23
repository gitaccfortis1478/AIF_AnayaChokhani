"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { WorkspaceClient } from "../components/WorkspaceClient";

function Project() {
  const id = useSearchParams().get("id");
  return id ? <WorkspaceClient key={id} routeId={id} /> : <a href="/workspace/">Open your workspace</a>;
}

export default function ProjectPage() {
  return <main className="workspace-page"><Suspense fallback="Opening project…"><Project /></Suspense></main>;
}
