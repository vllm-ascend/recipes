"use client";

import { usePathname } from "next/navigation";

export function catalogHref({ catalogPath, index }, mode, pathname, search = "") {
  const base = mode === "ascend" ? `${catalogPath}/ascend` : catalogPath;
  const parts = (pathname || "/").split("/").filter(Boolean);
  const relative = parts.join("/");
  const query = new URLSearchParams(search);

  if (mode === "ascend") {
    const model = Object.keys(index).find((id) => id.toLowerCase() === relative.toLowerCase());
    if (parts.length >= 2 && !model) {
      return `${base}/browse/?${new URLSearchParams({ unavailable: relative })}`;
    }
    if (model) {
      const hardware = query.get("hardware");
      const variant = query.get("variant");
      const allowed = variant ? index[model][variant] : Object.values(index[model]).flat();
      const compatible = hardware && allowed?.includes(hardware);
      return `${base}/${model}/${compatible && query.size ? "?" + query : ""}`;
    }
    if (relative === "browse") {
      const hardware = new Set(Object.values(index).flatMap((variants) => Object.values(variants).flat()));
      const choices = (query.get("hw") || "").split(",").filter((id) => hardware.has(id));
      query.delete("hw");
      if (choices.length) query.set("hw", choices.join(","));
    } else if (parts.length === 1 && relative !== "api"
      && !Object.keys(index).some((id) => id.split("/")[0].toLowerCase() === relative.toLowerCase())) {
      return `${base}/browse/`;
    }
  }
  query.delete("unavailable");
  return `${base}/${relative ? relative + "/" : ""}${query.size ? "?" + query : ""}`;
}

export function CatalogSwitch({ catalog }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Recipe catalog" className="inline-flex shrink-0 rounded-lg border border-border bg-muted/40 p-0.5">
      {[["all", "All models"], ["ascend", "Ascend only"]].map(([mode, label]) => {
        const active = catalog.view === mode;
        const style = active ? "bg-card text-ascend-red shadow-sm" : "text-muted-foreground hover:text-foreground";
        return (
          <a
            key={mode}
            href={catalogHref(catalog, mode, pathname)}
            aria-current={active ? "page" : undefined}
            className={`whitespace-nowrap rounded-md px-2 py-1.5 text-xs font-medium ${style}`}
            onClick={(event) => {
              if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              if (!active) window.location.assign(catalogHref(catalog, mode, pathname, window.location.search));
            }}
          >
            {label}
          </a>
        );
      })}
    </nav>
  );
}
