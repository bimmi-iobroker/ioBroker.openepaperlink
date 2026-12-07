/**
 * Value of "Sends today" on the tag card.
 *
 * @param sendsToday - sends of the tag today
 * @param _dailyLimit - daily limit of the tag (own value or instance value)
 * @param instanceMax - instance setting `maxSendsPerDay`
 * @returns `3 / 48`, only the count without a limit
 */
export function sendsTodayText(sendsToday: number, _dailyLimit: number, instanceMax: number): string {
    return instanceMax > 0 ? `${sendsToday} / ${instanceMax}` : String(sendsToday);
}
