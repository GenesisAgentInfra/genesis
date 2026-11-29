import { useLayoutEffect, useRef } from "react"
import { ChevronRight } from "lucide-react"
import { ModuleTile } from "@/architecture/nodes"
import { Evidence } from "@/components/evidence"
import {
  FloatingPanel,
  InspectorBody,
  InspectorCard,
} from "@/components/inspector"
import { Button, buttonVariants } from "@/components/ui/button"
import type { Strings } from "@/i18n"
import { cn } from "@/lib/utils"
import type { Model } from "@/model"
import { sourceLinkOf } from "@/presentation"
import type { CodeArchitecture, CodeModule } from "@/types"

export function ModuleDetails({
  architecture,
  module,
  model,
  t,
  narrow,
  leaving,
  onExited,
  close,
  select,
}: {
  architecture: CodeArchitecture
  module: CodeModule
  model: Model
  t: Strings
  narrow: boolean
  leaving?: boolean
  onExited?: () => void
  close: () => void
  select: (id: string) => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [module.id])
  const byId = new Map(architecture.modules.map((item) => [item.id, item]))
  const evidenceIds = module.evidence.map((ref) => ref.evidence_id)
  return (
    <FloatingPanel
      data-architecture-details
      aria-labelledby="module-details-title"
      narrow={narrow}
      leaving={leaving}
      onExited={onExited}
    >
      <InspectorCard
        title={module.name}
        titleId="module-details-title"
        headingRef={heading}
        icon={<ModuleTile small />}
        source={sourceLinkOf(model.payload, evidenceIds)}
        onClose={close}
        t={t}
      >
        <InspectorBody>
          <div className="min-w-0 space-y-xl">
            <p className="text-body-m [overflow-wrap:anywhere] text-ink-2">
              {module.responsibility}
            </p>
            {[
              [t.moduleInterface, module.interface],
              [t.moduleImplementation, module.implementation],
            ].map(([label, value]) => (
              <section className="min-w-0 space-y-s" key={label}>
                <h3 className="text-body-m font-medium">{label}</h3>
                <p className="text-body-m [overflow-wrap:anywhere] whitespace-pre-line text-ink-2">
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
                <section key={side} className="min-w-0 space-y-s">
                  <h3 className="text-body-m font-medium">
                    {side === "source" ? t.dependsOn : t.usedBy}
                  </h3>
                  <ul className="space-y-m">
                    {relations.map((edge) => {
                      const other = byId.get(
                        side === "source" ? edge.target : edge.source
                      )
                      if (!other) return null
                      return (
                        <li
                          key={other.id}
                          className="space-y-s corner-m bg-field p-l"
                        >
                          <Button
                            variant="link"
                            size="sm"
                            className="h-auto max-w-full justify-start px-0 text-left whitespace-normal"
                            onClick={() => select(other.id)}
                          >
                            <span className="min-w-0 [overflow-wrap:anywhere]">
                              {other.name}
                            </span>
                            <ChevronRight aria-hidden data-icon="inline-end" />
                          </Button>
                          <p className="text-body-m [overflow-wrap:anywhere] text-ink-2">
                            {edge.label}
                          </p>
                          <details className="group/evidence">
                            <summary
                              className={cn(
                                buttonVariants({
                                  variant: "outline",
                                  size: "sm",
                                }),
                                "w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden"
                              )}
                            >
                              {t.moduleSources}
                              <ChevronRight
                                aria-hidden
                                data-icon="inline-end"
                                className="size-3.5 transition-transform duration-(--motion-duration) group-open/evidence:rotate-90"
                              />
                            </summary>
                            <div className="pt-l">
                              <Evidence
                                model={model}
                                t={t}
                                ids={edge.evidence.map(
                                  (ref) => ref.evidence_id
                                )}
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
            <section className="min-w-0 space-y-s">
              <h3 className="text-body-m font-medium">{t.moduleSources}</h3>
              <Evidence model={model} t={t} ids={evidenceIds} />
            </section>
          </div>
        </InspectorBody>
      </InspectorCard>
    </FloatingPanel>
  )
}
