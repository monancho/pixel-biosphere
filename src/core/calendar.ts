/** 정수 날짜의 주기 파형을 한 주기만 계산한다. 각 런타임의 삼각함수 근삿값이 생태 상태로 전파되는 것을 피한다. */
export function calendarWave(period: number, phase = 0): (day: number) => number {
  const values = Float64Array.from({ length: period }, (_, day) => {
    let turns = day / period + phase
    turns -= Math.floor(turns + 0.5)
    if (turns > 0.25) turns = 0.5 - turns
    else if (turns < -0.25) turns = -0.5 - turns
    const angle = 2 * Math.PI * turns
    // −π/2~π/2에서 사인 급수의 19차 항까지 합하면 다음 항의 크기가 3×10⁻¹⁶보다 작다.
    const negativeSquare = -angle * angle
    let term = angle, sum = angle
    for (let power = 3; power <= 19; power += 2) {
      term *= negativeSquare / ((power - 1) * power)
      sum += term
    }
    return sum
  })
  return day => values[day % period]
}
