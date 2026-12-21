'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useT } from '@/lib/i18n'
import { isForbiddenResponse } from '@/lib/http/api-response'
import { LoadingSpinner } from '@/components/LoadingSpinner'
import { formatClinicDateTimeForLanguage } from '@/lib/datetime/clinic-timezone'
import {
  type PhysicalExamAuditSummary,
  type RosData,
  type ExamData,
  type RosExamData,
  type SystemStatus,
  type RosStatus,
  type ExamStatus,
  rosRowStatus,
  examStatusOf,
} from '@/lib/encounter/physical-examination'
import { EXAM_ROWS, rosRowsForSex, type ExamRowDef, type RosRowDef } from '@/lib/encounter/physical-examination-rows'

// ── Status toggle button ──────────────────────────────────────────────────────

type StatusWord = RosStatus | ExamStatus

const STATUS_LABEL: Record<StatusWord, string> = {
  denies: 'Denies',
  positive: 'Positive',
  not_asked: 'Not asked',
  normal: 'Normal',
  abnormal: 'Abnormal',
  not_performed: 'Not performed',
  deferred: 'Deferred',
}

const STATUS_TONE: Record<StatusWord, string> = {
  denies: 'bg-emerald-100 text-emerald-800 border-emerald-400 font-bold ring-1 ring-emerald-400',
  normal: 'bg-emerald-100 text-emerald-800 border-emerald-400 font-bold ring-1 ring-emerald-400',
  positive: 'bg-red-100 text-red-800 border-red-400 font-bold ring-1 ring-red-400',
  abnormal: 'bg-red-100 text-red-800 border-red-400 font-bold ring-1 ring-red-400',
  not_asked: 'bg-slate-200 text-slate-600 border-slate-400 font-bold ring-1 ring-slate-400',
  not_performed: 'bg-slate-200 text-slate-600 border-slate-400 font-bold ring-1 ring-slate-400',
  deferred: 'bg-amber-100 text-amber-800 border-amber-400 font-bold ring-1 ring-amber-400',
}

/** Full-word status toggle; stored values are words, never "N". */
function StatusBtn({
  value, current, disabled, onChange,
}: {
  value: StatusWord
  current: StatusWord | null
  disabled: boolean
  onChange: (v: StatusWord | null) => void
}) {
  const active = current === value
  const baseClass = 'h-8 px-2 text-xs rounded border transition-all whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed'
  const activeClass = active ? STATUS_TONE[value] : 'border-slate-200 text-slate-500 hover:border-slate-400 hover:text-slate-700 bg-white'

  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={active}
      onClick={() => onChange(active ? null : value)}
      className={`${baseClass} ${activeClass}`}
    >
      {STATUS_LABEL[value]}
    </button>
  )
}

const ROS_CHOICES: RosStatus[] = ['denies', 'positive', 'not_asked']
const EXAM_CHOICES: ExamStatus[] = ['normal', 'abnormal', 'not_performed', 'deferred']

// ── Props ─────────────────────────────────────────────────────────────────────

type Props = {
  encounterId: number
  encounterStatus: string
  canEdit: boolean
  /** Patient sex: GYN rows show for female, Male GU for male; both when unknown. */
  patientSex?: string | null
  onSaved?: () => void
}

// ── Main component ────────────────────────────────────────────────────────────

export function EncounterPhysicalExamPanel({
  encounterId,
  encounterStatus,
  canEdit,
  patientSex,
  onSaved,
}: Props) {
  const rosRows = rosRowsForSex(patientSex)
  const { t, language } = useT()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [syncingChart, setSyncingChart] = useState(false)
  const [editable, setEditable] = useState(canEdit)
  const [rosExam, setRosExam] = useState<RosExamData>({})
  const [savedRosExam, setSavedRosExam] = useState<RosExamData>({})
  const [lastAudit, setLastAudit] = useState<PhysicalExamAuditSummary>(null)

  const isDirty = JSON.stringify(rosExam) !== JSON.stringify(savedRosExam)
  const locked = !editable

  const cancelChanges = () => {
    setRosExam(savedRosExam)
  }

  const formatAudit = (audit: NonNullable<PhysicalExamAuditSummary>) => {
    const when = formatClinicDateTimeForLanguage(audit.updated_at, language)
    const name = audit.editor_name || t('common.unknown')
    const roleLabel =
      audit.editor_role === 'doctor' ? t('encounter_modal.soap_role_doctor') :
      audit.editor_role === 'nurse' || audit.editor_role === 'staff' ? t('encounter_modal.soap_role_nurse') :
      audit.editor_role === 'admin' ? t('encounter_modal.soap_role_admin') :
      audit.editor_role || ''
    return t('encounter_modal.pe_last_edited', { name, role: roleLabel, when })
  }

  const loadExam = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/encounters/${encounterId}/physical-examination`, { credentials: 'include' })
      const json = await res.json()
      if (!res.ok) {
        if (isForbiddenResponse(res.status)) {
          setEditable(false)
          return
        }
        throw new Error(json.error || t('encounter_modal.pe_load_failed'))
      }
      const data = (json.ros_exam as RosExamData) ?? {}
      setRosExam(data)
      setSavedRosExam(data)
      setLastAudit((json.last_audit as PhysicalExamAuditSummary) ?? null)
      setEditable(Boolean(json.editable) && canEdit)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('encounter_modal.pe_load_failed'))
    } finally {
      setLoading(false)
    }
  }, [encounterId, canEdit, t])

  useEffect(() => { void loadExam() }, [loadExam, encounterStatus])

  const clearFindings = (
    map: Record<string, string[]> | undefined,
    key: string
  ): Record<string, string[]> | undefined => {
    if (!map || !(key in map)) return map
    const next = { ...map }
    delete next[key]
    return Object.keys(next).length ? next : undefined
  }

  const setRosStatus = (key: keyof RosData, value: SystemStatus) => {
    setRosExam(prev => {
      const ros = { ...prev.ros, [key]: value }
      // Picking anything but "positive" clears the symptom capsules for that row.
      const ros_findings = value === 'positive' ? prev.ros_findings : clearFindings(prev.ros_findings, key as string)
      return { ...prev, ros, ros_findings }
    })
  }

  const setExamStatus = (key: keyof ExamData, value: SystemStatus) => {
    setRosExam(prev => {
      const exam = { ...prev.exam, [key]: value }
      const exam_findings = value === 'abnormal' ? prev.exam_findings : clearFindings(prev.exam_findings, key as string)
      return { ...prev, exam, exam_findings }
    })
  }

  const toggleFinding = (section: 'ros' | 'exam', rowKey: string, label: string) => {
    setRosExam(prev => {
      const mapKey = section === 'ros' ? 'ros_findings' : 'exam_findings'
      const current = { ...(prev[mapKey] ?? {}) }
      const selected = current[rowKey] ?? []
      const next = selected.includes(label)
        ? selected.filter(l => l !== label)
        : [...selected, label]

      if (next.length === 0) delete current[rowKey]
      else current[rowKey] = next

      const nextMap = Object.keys(current).length ? current : undefined
      const anyAbnormal = next.length > 0

      if (section === 'ros') {
        const ros = { ...prev.ros }
        if (anyAbnormal) ros[rowKey as keyof RosData] = 'positive' as never
        else if (rosRowStatus(prev, rowKey as keyof RosData) === 'positive') ros[rowKey as keyof RosData] = null as never
        return { ...prev, ros, ros_findings: nextMap }
      }

      const exam = { ...prev.exam }
      if (anyAbnormal) exam[rowKey as keyof ExamData] = 'abnormal' as never
      else if (examStatusOf(prev.exam?.[rowKey as keyof ExamData]) === 'abnormal') exam[rowKey as keyof ExamData] = null as never
      return { ...prev, exam, exam_findings: nextMap }
    })
  }

  const setRosText = (key: keyof RosData, value: string) => {
    setRosExam(prev => ({ ...prev, ros: { ...prev.ros, [key]: value || null } }))
  }

  const setExamText = (key: keyof ExamData, value: string) => {
    setRosExam(prev => ({ ...prev, exam: { ...prev.exam, [key]: value || null } }))
  }

  const setAllRos = (value: RosStatus) => {
    setRosExam(prev => {
      const ros = { ...prev.ros }
      for (const row of rosRows) ros[row.key] = value
      const ros_findings = value === 'positive' ? prev.ros_findings : undefined
      return { ...prev, ros, ros_findings }
    })
  }

  const setAllExam = (value: ExamStatus) => {
    setRosExam(prev => {
      const exam = { ...prev.exam }
      for (const row of EXAM_ROWS) exam[row.key] = value
      const exam_findings = value === 'abnormal' ? prev.exam_findings : undefined
      return { ...prev, exam, exam_findings }
    })
  }

  const setRemarks = (value: string) => {
    setRosExam(prev => ({ ...prev, remarks: value || null }))
  }

  const save = async () => {
    if (locked || !isDirty) return
    setSaving(true)
    try {
      const res = await fetch(`/api/encounters/${encounterId}/physical-examination`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ physical_examination: {}, ros_exam: rosExam }),
      })
      const json = await res.json()
      if (!res.ok) {
        if (isForbiddenResponse(res.status)) return
        throw new Error(json.error || t('encounter_modal.toast_save_failed'))
      }
      const data = (json.ros_exam as RosExamData) ?? rosExam
      setRosExam(data)
      setSavedRosExam(data)
      setLastAudit((json.last_audit as PhysicalExamAuditSummary) ?? null)
      setEditable(Boolean(json.editable) && canEdit)
      toast.success(t('encounter_modal.toast_saved'))
      onSaved?.()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('encounter_modal.toast_save_failed'))
    } finally {
      setSaving(false)
    }
  }

  const syncPatientChart = async () => {
    setSyncingChart(true)
    try {
      const res = await fetch(`/api/encounters/${encounterId}/physical-examination/sync-chart`, {
        method: 'POST',
        credentials: 'include',
      })
      const json = await res.json()
      if (!res.ok) {
        if (isForbiddenResponse(res.status)) return
        const message =
          res.status === 400
            ? t('encounter_modal.pe_sync_chart_no_data')
            : json.error || t('encounter_modal.pe_sync_chart_failed')
        throw new Error(message)
      }

      const action = json.action as string | undefined
      if (action === 'created') {
        toast.success(t('encounter_modal.pe_sync_chart_created'))
      } else if (action === 'updated') {
        toast.success(t('encounter_modal.pe_sync_chart_updated'))
      } else if (action === 'removed') {
        toast.message(t('encounter_modal.pe_sync_chart_removed'))
      } else {
        toast.success(t('encounter_modal.pe_sync_chart_updated'))
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('encounter_modal.pe_sync_chart_failed'))
    } finally {
      setSyncingChart(false)
    }
  }

  const renderBulkActions = (section: 'ros' | 'exam') => (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        disabled={locked || saving}
        onClick={() => (section === 'ros' ? setAllRos('denies') : setAllExam('normal'))}
        className="px-2.5 py-1 rounded border border-emerald-300 bg-emerald-50 text-emerald-800 text-xs font-semibold hover:bg-emerald-100 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {section === 'ros' ? t('encounter_modal.pe_all_denies') : t('encounter_modal.pe_all_normal')}
      </button>
      <button
        type="button"
        disabled={locked || saving}
        onClick={() => (section === 'ros' ? setAllRos('not_asked') : setAllExam('not_performed'))}
        className="px-2.5 py-1 rounded border border-slate-300 bg-slate-50 text-slate-700 text-xs font-semibold hover:bg-slate-100 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {section === 'ros' ? t('encounter_modal.pe_all_not_asked') : t('encounter_modal.pe_all_not_performed')}
      </button>
    </div>
  )

  // ── Row renderers ────────────────────────────────────────────────────────

  const renderFindingsCapsules = (
    section: 'ros' | 'exam',
    rowKey: string,
    findings: RosRowDef['findings']
  ) => {
    if (!findings.length) return null
    const selected =
      (section === 'ros' ? rosExam.ros_findings?.[rowKey] : rosExam.exam_findings?.[rowKey]) ?? []

    return (
      <div className="flex flex-wrap gap-1">
        {findings.map(finding => {
          const active = selected.includes(finding.label)
          return (
            <button
              key={finding.label}
              type="button"
              disabled={locked || saving}
              onClick={() => toggleFinding(section, rowKey, finding.label)}
              className={`px-2.5 py-1 rounded-full border text-xs font-medium transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
                active
                  ? 'bg-red-100 text-red-800 border-red-400 ring-1 ring-red-400'
                  : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400 hover:text-slate-700'
              }`}
            >
              {finding.label}
            </button>
          )
        })}
      </div>
    )
  }

  const renderRosRow = (row: RosRowDef) => {
    const status = rosRowStatus(rosExam, row.key)
    return (
      <tr key={row.key} className="border-b border-slate-100 last:border-0">
        <td className="py-2 pr-3 text-sm font-semibold text-slate-800 whitespace-nowrap w-[120px] align-top">{row.label}</td>
        <td className="py-2 pr-2 align-top">
          <div className="flex flex-wrap gap-1">
            {ROS_CHOICES.map(choice => (
              <StatusBtn key={choice} value={choice} current={status} disabled={locked || saving} onChange={v => setRosStatus(row.key, v)} />
            ))}
          </div>
        </td>
        <td className="py-2">
          {status === 'positive' ? renderFindingsCapsules('ros', row.key, row.findings) : null}
          {row.extras?.map(ex => (
            <input
              key={String(ex.key)}
              type="text"
              placeholder={ex.placeholder}
              disabled={locked || saving}
              value={(rosExam.ros?.[ex.key] as string | null | undefined) ?? ''}
              onChange={e => setRosText(ex.key, e.target.value)}
              className="mt-1.5 w-full text-sm bg-white border border-slate-200 rounded-lg px-2.5 py-1 focus:outline-none focus:ring-1 focus:ring-[#2E6EF3] disabled:opacity-50"
            />
          ))}
        </td>
      </tr>
    )
  }

  const renderExamRow = (row: ExamRowDef) => {
    const status = examStatusOf(rosExam.exam?.[row.key])
    const needsChaperone = Boolean(row.chaperoneKey) && (status === 'normal' || status === 'abnormal')
    const chaperone = row.chaperoneKey ? ((rosExam.exam?.[row.chaperoneKey] as string | null | undefined) ?? '') : ''
    return (
      <tr key={row.key} className="border-b border-slate-100 last:border-0">
        <td className="py-2 pr-3 text-sm font-semibold text-slate-800 whitespace-nowrap w-[120px] align-top">{row.label}</td>
        <td className="py-2 pr-2 align-top">
          <div className="flex flex-wrap gap-1">
            {EXAM_CHOICES.map(choice => (
              <StatusBtn key={choice} value={choice} current={status} disabled={locked || saving} onChange={v => setExamStatus(row.key, v)} />
            ))}
          </div>
        </td>
        <td className="py-2">
          {status === 'abnormal' ? renderFindingsCapsules('exam', row.key, row.findings) : null}
          {row.chaperoneKey && needsChaperone ? (
            <input
              type="text"
              placeholder={t('encounter_modal.pe_chaperone_ph')}
              disabled={locked || saving}
              value={chaperone}
              onChange={e => setExamText(row.chaperoneKey as keyof ExamData, e.target.value)}
              className={`mt-1.5 w-full text-sm bg-white border rounded-lg px-2.5 py-1 focus:outline-none focus:ring-1 focus:ring-[#2E6EF3] disabled:opacity-50 ${
                chaperone.trim() ? 'border-slate-200' : 'border-amber-400'
              }`}
            />
          ) : null}
          {row.extras?.map(ex => (
            <input
              key={String(ex.key)}
              type="text"
              placeholder={ex.placeholder}
              disabled={locked || saving}
              value={(rosExam.exam?.[ex.key] as string | null | undefined) ?? ''}
              onChange={e => setExamText(ex.key, e.target.value)}
              className="mt-1.5 w-full text-sm bg-white border border-slate-200 rounded-lg px-2.5 py-1 focus:outline-none focus:ring-1 focus:ring-[#2E6EF3] disabled:opacity-50"
            />
          ))}
        </td>
      </tr>
    )
  }

  // ── Render ───────────────────────────────────────────────────────────────

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-sm">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold text-slate-900">{t('encounter_modal.pe_title')}</h3>
          {lastAudit && (
            <p className="text-xs text-violet-700 mt-2 font-medium">{formatAudit(lastAudit)}</p>
          )}
          <p className="text-sm text-slate-500 mt-1">{t('encounter_modal.pe_subtitle')}</p>
          <p className="text-xs text-slate-400 mt-1">{t('encounter_modal.pe_all_optional')}</p>
        </div>
        {!loading ? (
          <button
            type="button"
            disabled={saving || syncingChart}
            onClick={() => void syncPatientChart()}
            title={t('encounter_modal.pe_sync_chart_hint')}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 hover:border-[#2E6EF3]/40 hover:text-[#2E6EF3] transition-colors disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
          >
            <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
              />
            </svg>
            {syncingChart ? t('encounter_modal.pe_sync_chart_running') : t('encounter_modal.pe_sync_chart')}
          </button>
        ) : null}
      </div>

      {loading ? (
        <div className="py-8 flex justify-center"><LoadingSpinner /></div>
      ) : (
        <>
          {/* Legend */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-slate-600">
            <span className="flex items-center gap-1.5">
              <span className="inline-flex items-center justify-center w-7 h-6 rounded border border-emerald-400 bg-emerald-100 text-emerald-800 font-bold text-xs">N</span>
              Normal
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-flex items-center justify-center w-7 h-6 rounded border border-red-400 bg-red-100 text-red-800 font-bold text-xs">A</span>
              Abnormal
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full border border-red-400 bg-red-100 text-red-800 font-medium text-xs">Finding</span>
              Click a finding to mark it abnormal
            </span>
            <span className="text-slate-400 text-xs">(click again to deselect)</span>
          </div>

          {/* Two-column ROS / EXAM tables */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            {/* ROS */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="bg-slate-50 px-4 py-2.5 border-b border-slate-200">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-sm font-bold text-slate-800 uppercase tracking-wide">ROS</span>
                  {!locked && renderBulkActions('ros')}
                </div>
                <p className="text-xs text-slate-500">{t('encounter_modal.pe_ros_hint')}</p>
              </div>
              <div className="px-4 py-1">
                <table className="w-full">
                  <tbody>
                    {rosRows.map(row => renderRosRow(row))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* EXAM */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="bg-slate-50 px-4 py-2.5 border-b border-slate-200">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-sm font-bold text-slate-800 uppercase tracking-wide">EXAM</span>
                  {!locked && renderBulkActions('exam')}
                </div>
                <p className="text-xs text-slate-500">{t('encounter_modal.pe_exam_hint')}</p>
              </div>
              <div className="px-4 py-1">
                <table className="w-full">
                  <tbody>
                    {EXAM_ROWS.map(row => renderExamRow(row))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Remarks */}
          <div>
            <label className="text-sm font-semibold text-slate-700 block mb-1.5">
              {t('encounter_modal.pe_remarks')}
            </label>
            <textarea
              rows={3}
              value={rosExam.remarks ?? ''}
              disabled={locked || saving}
              onChange={e => setRemarks(e.target.value)}
              className="w-full bg-[#f9fbff] border border-slate-200 rounded-xl px-3 py-2 text-slate-900 text-sm placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2E6EF3]/35 focus:border-[#2E6EF3] disabled:opacity-50 disabled:bg-slate-50 resize-y min-h-[72px] [color-scheme:light]"
              placeholder="Additional remarks…"
            />
          </div>

          {/* Save / Cancel — only when there are unsaved changes */}
          {!locked && isDirty ? (
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={cancelChanges}
                className="px-4 py-2 rounded-lg bg-slate-100 text-slate-700 text-sm font-medium hover:bg-slate-200 disabled:opacity-50"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void save()}
                className="px-4 py-2 bg-[#2E6EF3] text-white rounded-xl text-sm font-semibold hover:bg-[#256ae8] transition-colors disabled:opacity-50"
              >
                {saving ? t('encounter_modal.pe_saving') : t('encounter_modal.pe_save')}
              </button>
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
