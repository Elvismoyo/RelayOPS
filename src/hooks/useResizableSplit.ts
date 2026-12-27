// src/hooks/useResizableSplit.ts
import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'

interface UseResizableSplitOptions {
  storageKey: string
  defaultWidth: number
  minWidth: number
  maxWidth: number
  minSiblingWidth: number
  growDirection: 'left' | 'right'
  handleWidth?: number
  breakpointPx?: number
}

export function useResizableSplit({
  storageKey,
  defaultWidth,
  minWidth,
  maxWidth,
  minSiblingWidth,
  growDirection,
  handleWidth = 16,
  breakpointPx = 0,
}: UseResizableSplitOptions) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const dragStateRef = useRef<{ startX: number; startWidth: number } | null>(null)

  const [containerWidth, setContainerWidth] = useState<number>(0)
  const [isDragging, setIsDragging] = useState(false)

  const [desiredWidth, setDesiredWidth] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(storageKey)
      const parsed = saved ? Number(saved) : NaN
      if (Number.isFinite(parsed) && parsed >= minWidth) {
        return parsed
      }
    } catch {
      // ignore storage errors in restricted contexts
    }
    return defaultWidth
  })

  // track live container width so DevTools device toolbar & window resizes clamp immediately
  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const updateWidth = () => {
      setContainerWidth(Math.floor(el.getBoundingClientRect().width))
    }

    updateWidth()

    const observer = new ResizeObserver(() => {
      updateWidth()
    })
    observer.observe(el)

    return () => observer.disconnect()
  }, [])

  const minSplitSpace = Math.max(breakpointPx, minWidth + minSiblingWidth + handleWidth)
  const isSplitActive = containerWidth >= minSplitSpace

  const effectiveMax =
    containerWidth > 0
      ? Math.max(minWidth, Math.min(maxWidth, containerWidth - minSiblingWidth - handleWidth))
      : maxWidth

  const clampWidth = useCallback(
    (candidate: number) => Math.round(Math.min(effectiveMax, Math.max(minWidth, candidate))),
    [effectiveMax, minWidth],
  )

  const width = clampWidth(desiredWidth)

  const saveWidth = useCallback(
    (value: number) => {
      try {
        localStorage.setItem(storageKey, String(value))
      } catch {
        // ignore storage errors
      }
    },
    [storageKey],
  )

  useEffect(() => {
    if (!isDragging) return

    const handleWindowPointerMove = (e: globalThis.PointerEvent) => {
      if (!dragStateRef.current) return
      // flip drag delta depending on which side the panel is anchored to
      const deltaX =
        growDirection === 'right'
          ? e.clientX - dragStateRef.current.startX
          : dragStateRef.current.startX - e.clientX

      setDesiredWidth(clampWidth(dragStateRef.current.startWidth + deltaX))
    }

    const stopDragging = () => {
      if (!dragStateRef.current) return
      dragStateRef.current = null
      setIsDragging(false)
    }

    window.addEventListener('pointermove', handleWindowPointerMove)
    window.addEventListener('pointerup', stopDragging)
    window.addEventListener('pointercancel', stopDragging)

    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove)
      window.removeEventListener('pointerup', stopDragging)
      window.removeEventListener('pointercancel', stopDragging)
    }
  }, [clampWidth, growDirection, isDragging])

  useEffect(() => {
    // A phone layout should never overwrite the preferred desktop split.
    if (!isDragging && isSplitActive) {
      saveWidth(desiredWidth)
    }
  }, [isDragging, isSplitActive, saveWidth, desiredWidth])

  const handlePointerDown = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (!isSplitActive) return
      e.preventDefault()
      dragStateRef.current = {
        startX: e.clientX,
        startWidth: width,
      }
      setIsDragging(true)
    },
    [isSplitActive, width],
  )

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (!isSplitActive) return
      const step = e.shiftKey ? 32 : 16

      if (e.key === 'ArrowRight') {
        e.preventDefault()
        const delta = growDirection === 'right' ? step : -step
        setDesiredWidth(clampWidth(width + delta))
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        const delta = growDirection === 'right' ? -step : step
        setDesiredWidth(clampWidth(width + delta))
      }
    },
    [clampWidth, growDirection, isSplitActive, width],
  )

  const resetWidth = useCallback(() => {
    const next = clampWidth(defaultWidth)
    setDesiredWidth(next)
    saveWidth(next)
  }, [clampWidth, defaultWidth, saveWidth])

  return {
    containerRef,
    width,
    minWidth,
    effectiveMax,
    isSplitActive,
    isDragging,
    handlePointerDown,
    handleKeyDown,
    resetWidth,
  }
}
