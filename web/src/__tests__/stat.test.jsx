import React from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import { describe, it, expect, onTestFinished } from 'vitest'
import Stat from '../components/Stat.jsx'

// setup.js reports reduced motion, so motionOK() is false and the count-up shows its final value.
describe('Stat', () => {
  it('shows the label, the integer value, the delta as text, and the sparkline slot', () => {
    render(
      <Stat label="Skills" value={42} delta="+3 since last week">
        <svg data-testid="spark" />
      </Stat>,
    )
    expect(screen.getByText('Skills').className).toBe('stat-label')
    expect(screen.getByText('42').className).toBe('stat-value mono')
    expect(screen.getByText('+3 since last week')).toBeTruthy()
    expect(screen.getByTestId('spark')).toBeTruthy()
  })

  // With motion allowed the count-up runs through anime.js for real: it starts at 0 and lands
  // on the value. The one test that drives animate() past reduced motion, so an anime.js
  // major that breaks a tween on a plain object, onUpdate, onComplete or complete() fails here.
  it('counts up from 0 to the value when motion is allowed', async () => {
    window.matchMedia = (q) => ({ matches: false, media: q })
    onTestFinished(() => delete window.matchMedia)
    render(<Stat label="Skills" value={42} />)
    expect(screen.getByText('0').className).toBe('stat-value mono')
    await waitFor(() => expect(screen.getByText('42').className).toBe('stat-value mono'), {
      timeout: 3000,
    })
  })

  it('shows a non-integer or non-numeric value as given, never rounded', () => {
    const { rerender } = render(<Stat label="Pass rate" value={99.5} />)
    expect(screen.getByText('99.5')).toBeTruthy()
    rerender(<Stat label="Pass rate" value="—" />)
    expect(screen.getByText('—')).toBeTruthy()
  })

  it('renders no delta line when none is given', () => {
    const { container } = render(<Stat label="Skills" value={0} />)
    expect(screen.getByText('0')).toBeTruthy()
    expect(container.querySelector('.stat-delta')).toBeNull()
  })
})
