export type SetType = 'normal' | 'warmup' | 'dropset' | 'failure';

export interface RepRange {
  start: number;
  end: number;
}

export interface RoutineSet {
  type: SetType;
  weight_kg: number | null;
  reps: number | null;
  distance_meters: number | null;
  duration_seconds: number | null;
  custom_metric: number | null;
  rep_range?: RepRange | null;
}

export interface RoutineExercise {
  title: string;
  exercise_template_id: string;
  superset_id: number | null;
  rest_seconds: number | null;
  notes: string | null;
  sets: RoutineSet[];
}

export interface Routine {
  id: string;
  title: string;
  folder_id: number | null;
  updated_at: string;
  notes?: string | null;
  exercises: RoutineExercise[];
}

export interface ExerciseTemplate {
  id: string;
  title: string;
  type: string;
  equipment?: string;
  secondary_muscle_groups?: string[];
}

/** One logged set, as returned by GET /v1/exercise_history/{templateId}. */
export interface HistorySet {
  workout_id: string;
  workout_title?: string | null;
  workout_start_time: string;
  weight_kg: number | null;
  reps: number | null;
  duration_seconds: number | null;
  rpe: number | null;
  set_type: SetType;
}
