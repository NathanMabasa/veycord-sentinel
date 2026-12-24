/** The month in words, because 1/2/2027 is January to some people and February to others. */
export const plainDate = (value: string) => new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
