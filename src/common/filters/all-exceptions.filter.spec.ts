import {
  HttpException,
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import { AllExceptionsFilter } from './http-exception.filter';
import type { ArgumentsHost } from '@nestjs/common';

describe('AllExceptionsFilter', () => {
  let filter: AllExceptionsFilter;
  let mockResponse: { status: jest.Mock; json: jest.Mock };
  let mockRequest: { url: string; correlationId?: string };
  let mockHost: ArgumentsHost;

  beforeEach(() => {
    filter = new AllExceptionsFilter();

    mockResponse = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };

    mockRequest = {
      url: '/auth/token',
      correlationId: 'corr-789',
    };

    mockHost = {
      switchToHttp: () => ({
        getResponse: () => mockResponse,
        getRequest: () => mockRequest,
      }),
    } as unknown as ArgumentsHost;
  });

  it('should handle HttpException with correct status and correlationId', () => {
    const exception = new BadRequestException('Missing required parameter');

    filter.catch(exception, mockHost);

    expect(mockResponse.status).toHaveBeenCalledWith(400);
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 400,
        message: 'Missing required parameter',
        correlationId: 'corr-789',
      }),
    );
    // Verify timestamp is an ISO string
    const calls = mockResponse.json.mock.calls as [{ timestamp: string }][];
    const jsonArg = calls[0]?.[0];
    expect(jsonArg?.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('should handle 5xx HttpException', () => {
    const exception = new InternalServerErrorException(
      'Database connection failed',
    );

    filter.catch(exception, mockHost);

    expect(mockResponse.status).toHaveBeenCalledWith(500);
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 500,
        message: 'Database connection failed',
        correlationId: 'corr-789',
      }),
    );
  });

  it('should handle HttpException with string response', () => {
    const exception = new HttpException('Custom error string', 422);

    filter.catch(exception, mockHost);

    expect(mockResponse.status).toHaveBeenCalledWith(422);
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 422,
        message: 'Custom error string',
      }),
    );
  });

  it('should handle unknown errors as 500 with generic message', () => {
    const exception = new Error('Unexpected boom');

    filter.catch(exception, mockHost);

    expect(mockResponse.status).toHaveBeenCalledWith(500);
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 500,
        message: 'Internal Server Error',
        correlationId: 'corr-789',
      }),
    );
  });

  it('should handle non-Error thrown values as 500', () => {
    filter.catch('string error', mockHost);

    expect(mockResponse.status).toHaveBeenCalledWith(500);
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 500,
        message: 'Internal Server Error',
      }),
    );
  });

  it('should use "unknown" when correlationId is not present', () => {
    mockRequest.correlationId = undefined;

    const exception = new BadRequestException('Test');

    filter.catch(exception, mockHost);

    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        correlationId: 'unknown',
      }),
    );
  });
});
