import { registerDecorator } from 'class-validator';
import {
  IsString,
  Matches,
  MaxLength,
  MinLength,
  type ValidationArguments,
} from 'class-validator';

type Coordinate = 'latitude' | 'longitude';

function ShippingCoordinate(coordinate: Coordinate): PropertyDecorator {
  return (target, propertyKey) => {
    registerDecorator({
      name: 'shippingCoordinate',
      target: target.constructor,
      propertyName: String(propertyKey),
      validator: {
        validate(_value: unknown, { object }: ValidationArguments) {
          const address = object as Partial<ShippingAddressDto>;
          const latitude = address.latitude;
          const longitude = address.longitude;

          if (latitude === undefined && longitude === undefined) return true;
          if (latitude === undefined || longitude === undefined) return false;

          const value = coordinate === 'latitude' ? latitude : longitude;
          const limit = coordinate === 'latitude' ? 90 : 180;
          return (
            typeof value === 'number' &&
            Number.isFinite(value) &&
            value >= -limit &&
            value <= limit
          );
        },
        defaultMessage: ({ property }: ValidationArguments) =>
          `${property} must be a valid coordinate and latitude and longitude must be supplied together`,
      },
    });
  };
}

export class ShippingAddressDto {
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  @Matches(/^[^\0]*$/u)
  recipientName!: string;

  @IsString()
  @MinLength(5)
  @MaxLength(30)
  @Matches(/^[^\0]*$/u)
  phone!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  @Matches(/^[^\0]*$/u)
  city!: string;

  @IsString()
  @MinLength(4)
  @MaxLength(500)
  @Matches(/^[^\0]*$/u)
  details!: string;

  @ShippingCoordinate('latitude')
  latitude?: number;

  @ShippingCoordinate('longitude')
  longitude?: number;
}
