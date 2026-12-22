import { existsSync } from 'node:fs'
import {
    copyTemplateDirRecorded,
    templatesDir,
    updateFromTemplateDirs,
    type InstalledFeatureRecord,
    type RunContext,
    type UpdateReport,
} from '@battlestack/core'

/**
 * Source directories of a template, resolved from `<caller-dir>/../..`. `templates/<name>` is shared
 * by every Nuxt major; `templates-<framework>/<name>`, where it exists, adds or replaces files for one.
 */
export function templateLayers(ctx: RunContext, callerUrl: string, templateName: string): string[] {
    const shared = templatesDir(callerUrl, '..', '..', 'templates', templateName)
    const override = templatesDir(callerUrl, '..', '..', `templates-${ctx.framework.id}`, templateName)
    return existsSync(override) ? [shared, override] : [shared]
}

/** Template-emit helpers resolving names through `templateLayers`. */
export function emitTemplate(
    ctx: RunContext,
    featureId: string,
    callerUrl: string,
    templateName: string,
): Promise<void> {
    return copyTemplateDirRecorded(ctx, featureId, templateLayers(ctx, callerUrl, templateName))
}

export function emitTemplateUpdate(
    ctx: RunContext,
    featureId: string,
    callerUrl: string,
    templateName: string,
    prev: InstalledFeatureRecord | null,
): Promise<UpdateReport> {
    return emitTemplateUpdateMany(ctx, featureId, callerUrl, [templateName], prev)
}

/** Multi-subtree variant. `opts.keepRels` lists feature paths outside every subtree. */
export function emitTemplateUpdateMany(
    ctx: RunContext,
    featureId: string,
    callerUrl: string,
    templateNames: string[],
    prev: InstalledFeatureRecord | null,
    opts: { keepRels?: string[] } = {},
): Promise<UpdateReport> {
    const srcDirs = templateNames.flatMap((name) => templateLayers(ctx, callerUrl, name))
    return updateFromTemplateDirs(ctx, featureId, srcDirs, prev, opts.keepRels)
}
