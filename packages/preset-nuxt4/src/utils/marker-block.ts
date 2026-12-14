/**
 * Keeps or drops a `<!-- battlestack:<name> -->` … `<!-- /battlestack:<name> -->` block.
 *
 * Dropping also takes one blank line above the opening marker, so removing a block that
 * was separated from its neighbour does not leave the separator behind.
 */
export function applyMarkerBlock(content: string, name: string, enabled: boolean): string {
    if (enabled) {
        return content.replaceAll(new RegExp(`[ \\t]*<!-- /?battlestack:${name} -->\\n`, 'g'), '')
    }
    return content.replace(
        new RegExp(
            `(?:^[ \\t]*\\n)?[ \\t]*<!-- battlestack:${name} -->\\n[\\s\\S]*?<!-- /battlestack:${name} -->\\n`,
            'm',
        ),
        '',
    )
}
