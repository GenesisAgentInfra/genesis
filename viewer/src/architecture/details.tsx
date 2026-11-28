import { useLayoutEffect, useRef } from "react"
import { X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Evidence } from "@/components/evidence"
import type { Strings } from "@/i18n"
import type { Model } from "@/model"
import type { CodeArchitecture, CodeModule } from "@/types"

export function ModuleDetails({
  architecture,
  module,
  model,
  t,
  close,
  select,
}: {
  architecture: CodeArchitecture
  module: CodeModule
  model: Model
  t: Strings
  close: () => void
  select: (id: string) => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const panel = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (panel.current) panel.current.scrollTop = 0
    heading.current?.focus({ preventScroll: true })
  }, [module.id])
  const byId = new Map(architecture.modules.map((item) => [item.id, item]))
  return (
    <aside
      data-architecture-details
      ref={panel}
      aria-labelledby="module-details-title"
      className="relative z-10 max-h-[49%] shrink-0 overflow-auto bg-card p-xl text-body-m text-ink shadow-lg md:max-h-none md:w-[min(360px,36vw)] md:edge-l-s md:border-line md:p-xxl"
    >
      <header className="flex items-start justify-between gap-m">
        <h2
          ref={heading}
          tabIndex={-1}
          id="module-details-title"
          className="font-display text-body-xl font-medium wrap-anywhere outline-none"
        >
          {module.name}
        </h2>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t.close}
          onClick={close}
        >
          <X />
        </Button>
      </header>
      <p className="mt-s text-ink-2">{module.responsibility}</p>
      {[
        [t.moduleInterface, module.interface],
        [t.moduleImplementation, module.implementation],
      ].map(([label, value]) => (
        <section className="mt-xl" key={label}>
          <h3 className="mb-xs font-medium">{label}</h3>
          <p className="wrap-anywhere whitespace-pre-line text-ink-2">
            {value}
          </p>
        </section>
      ))}
      {(["source", "target"] as const).map((side) => {
        const relations = architecture.dependencies.filter(
          (edge) => edge[side] === module.id
        )
        if (!relations.length) return null
        return (
          <section key={side} className="mt-xl">
            <h3 className="mb-s font-medium">
              {side === "source" ? t.dependsOn : t.usedBy}
            </h3>
            <ul className="flex flex-col gap-l">
              {relations.map((edge) => {
                const other = byId.get(
                  side === "source" ? edge.target : edge.source
                )
                if (!other) return null
                return (
                  <li key={other.id} className="edge-l-s border-line pl-m">
                    <button
                      type="button"
                      className="cursor-pointer text-left font-medium wrap-anywhere underline underline-offset-4"
                      onClick={() => select(other.id)}
                    >
                      {other.name}
                    </button>
                    <p className="my-xs wrap-anywhere text-ink-2">
                      {edge.label}
                    </p>
                    <details className="text-body-s text-ink-2">
                      <summary className="cursor-pointer">
                        {t.moduleSources}
                      </summary>
                      <div className="pt-s">
                        <Evidence
                          model={model}
                          t={t}
                          ids={edge.evidence.map((ref) => ref.evidence_id)}
                        />
                      </div>
                    </details>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
      <section className="mt-xl">
        <h3 className="mb-s font-medium">{t.moduleSources}</h3>
        <Evidence
          model={model}
          t={t}
          ids={module.evidence.map((ref) => ref.evidence_id)}
        />
      </section>
    </aside>
  )
}
