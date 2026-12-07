/**
 * Value of "Sends today" on the tag card, divided by the daily limit of the tag (own value or instance value).
 *
 * @param sendsToday - sends of the tag today
 * @param dailyLimit - daily limit of the tag (own value or instance value)
 * @param instanceMax - instance setting `maxSendsPerDay`, used when the tag gives no limit
 * @returns `3 / 48`, only the count without a limit
 */
export function sendsTodayText(sendsToday: number, dailyLimit: number, instanceMax: number): string {
    const limit = dailyLimit > 0 ? dailyLimit : instanceMax;
    return limit > 0 ? `${sendsToday} / ${limit}` : String(sendsToday);
}
