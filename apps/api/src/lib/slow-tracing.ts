import { SpanKind } from '@opentelemetry/api';
import { BatchSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { metricRoutePath } from './operational-metrics';

export function createSlowRequestTracer(url: string) {
  const endpoint = new URL(url);
  if (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname))) {
    throw new Error('OTLP_HTTPS_OR_LOOPBACK_REQUIRED');
  }
  const provider = new TracerProvider({ spanProcessors: [new BatchSpanProcessor({
    exporter: new OTLPTraceExporter({ url, timeoutMillis: 3000 }),
    maxQueueSize: 256, maxExportBatchSize: 32, exportTimeoutMillis: 4000,
  })] });
  const tracer = provider.getTracer('drapixai-api');
  return {
    shutdown: () => provider.shutdown(),
    observe(method: string, path: string, template: unknown, status: number, start: number, end: number) {
      if (end - start < 500) return;
      const route = metricRoutePath(path, template);
      const verb = ['GET','POST','PUT','DELETE','PATCH','HEAD','OPTIONS'].includes(method) ? method : 'OTHER';
      const span = tracer.startSpan(verb + ' ' + route, { kind: SpanKind.SERVER, startTime: start,
        attributes: { 'http.request.method': verb, 'http.route': route, 'http.response.status_code': status },
      });
      span.end(end);
    },
  };
}
