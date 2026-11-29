import { useLayoutEffect, useRef } from "react"
import { ModuleTile } from "@/architecture/nodes"
import {
  FloatingPanel,
  InspectorBody,
  InspectorCard,
} from "@/components/inspector"
import type { Strings } from "@/i18n"
import type { CodeModule } from "@/types"

export function ModuleDetails({
  module,
  t,
  narrow,
  leaving,
  onExited,
  close,
}: {
  module: CodeModule
  t: Strings
  narrow: boolean
  leaving?: boolean
  onExited?: () => void
  close: () => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [module.id])
  const contract =
    module.input && module.outcome
      ? [
          [t.moduleInput, module.input],
          [t.moduleOutcome, module.outcome],
        ]
      : [[t.moduleInterface, module.interface]]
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
        onClose={close}
        t={t}
      >
        <InspectorBody>
          <div className="-mt-xl min-w-0">
            <section className="space-y-s">
              <h3 className="text-body-s font-medium text-ink-2">
                {t.moduleResponsibility}
              </h3>
              <p className="text-body-l [overflow-wrap:anywhere] whitespace-pre-line text-ink">
                {module.responsibility}
              </p>
            </section>
            <div className="mt-xl grid grid-cols-[auto_minmax(0,1fr)] gap-x-xl gap-y-l border-t border-line pt-xl">
              {contract.map(([label, value]) => (
                <section
                  key={label}
                  className="col-span-full grid grid-cols-subgrid items-baseline"
                >
                  <h3 className="text-body-s font-medium text-ink-2">
                    {label}
                  </h3>
                  <p className="text-body-m [overflow-wrap:anywhere] whitespace-pre-line text-ink">
                    {value}
                  </p>
                </section>
              ))}
            </div>
          </div>
        </InspectorBody>
      </InspectorCard>
    </FloatingPanel>
  )
}
