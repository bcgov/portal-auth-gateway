{{/*
Expand the chart name.
*/}}
{{- define "auth-sidecar.name" -}}
{{- default .Chart.Name .Values.appName | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Create a fully-qualified resource name using appName + chart name.
If appName is not set, fall back to chart name alone.
*/}}
{{- define "auth-sidecar.fullname" -}}
{{- if .Values.appName }}
{{- printf "%s-%s" .Values.appName "auth-sidecar" | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- .Chart.Name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}

{{/*
Common labels applied to all resources.
*/}}
{{- define "auth-sidecar.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
app.kubernetes.io/name: {{ include "auth-sidecar.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/component: auth-sidecar
{{- end }}

{{/*
Selector labels (stable subset used in matchLabels).
*/}}
{{- define "auth-sidecar.selectorLabels" -}}
app.kubernetes.io/name: {{ include "auth-sidecar.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{/*
Render the nginx.conf content.
Referenced from configmap.yaml via {{ include "auth-sidecar.nginx-conf" . }}.
*/}}
{{- define "auth-sidecar.nginx-conf" -}}
{{ include "auth-sidecar.nginx-conf-tpl" . }}
{{- end }}
